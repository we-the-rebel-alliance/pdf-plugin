# PDF

<!-- header:start -->
<!-- header:meta {"title":"PDF","tagline_1":"Local PDF reading, OCR, search, rendering, editing and redaction via Darkline.","tagline_2":"Strictly workspace-confined and untrusted-framed for OpenCode.","strip":"plugin-contract v0.0.0-beta \u00b7 Darkline CLI \u00b7 zero network","licence":"MIT","lang":"TypeScript","has_release":true} -->

<div align="center">

[![ci](https://github.com/we-the-rebel-alliance/pdf-plugin/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/we-the-rebel-alliance/pdf-plugin/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-mkdocs%20material-blue.svg)](https://we-the-rebel-alliance.github.io/pdf-plugin/)
[![release](https://img.shields.io/github/v/release/we-the-rebel-alliance/pdf-plugin?include_prereleases&label=release&logo=github)](https://github.com/we-the-rebel-alliance/pdf-plugin/releases)
[![licence](https://img.shields.io/badge/licence-MIT-yellow.svg)](LICENSE)
[![runtime](https://img.shields.io/badge/runtime-TypeScript-orange.svg)](#development)

</div>

```text
 ____  ____  _____
|  _ \|  _ \|  ___|
| |_) | | | | |_
|  __/| |_| |  _|
|_|   |____/|_|

   Local PDF reading, OCR, search, rendering, editing and redaction via Darkline.
   Strictly workspace-confined and untrusted-framed for OpenCode.
```

<div align="center">

**Local PDF reading, OCR, search, rendering, editing and redaction via Darkline. Strictly workspace-confined and untrusted-framed for OpenCode.**
plugin-contract v0.0.0-beta · Darkline CLI · zero network

[Docs](https://we-the-rebel-alliance.github.io/pdf-plugin/) · [Quickstart](#30-second-start) · [Contract](docs/reference/contract.md) · [Development](#development) · [Security](https://github.com/we-the-rebel-alliance/pdf-plugin/security/policy)

</div>

<!-- header:end -->

`pdf-plugin` is a conforming OpenCode tools-only plugin on
[plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) v0.0.0-beta wrapping Darkline (`darkline` CLI)
for local PDF inspection, text extraction, OCR, search, rendering, comparison, transformation, export, annotation,
form filling, and redaction.

## What it does

- **Inspects PDFs (`info`).** Reports metadata, page count, dimensions, encryption, size breakdowns (`sizes`), colour inventories (`colors`), standards conformance (`standards`), outlines, forms, annotations, layers, attachments, fonts, and structured watermarks (`watermarks`).
- **Extracts text and OCR (`text`).** Extracts plain text, Markdown, layout-preserved columns, or word coordinates, with `ocr: "off"`, `"auto"`, or `"force"` via local PP-OCR ONNX models (`rten`).
- **Searches and compares (`search`, `diff`).** Runs `search` for text or a regular expression, `find` for text or a checked kind (`email`, `phone`, `iban`, `card`, `date`, `url`), `grep` across several PDFs, and a text or visual diff.
- **Preview-then-commit writes.** Pairs read-only `plan_*` previews with gated commits for `render`, `transform`, `export`, `annotate`, `form`, and `redact` (`effect: "ask"`). Every preview names its destination, says when it overwrites an existing file, and `plan_redact` lists every text, pattern, regular expression and area it will remove.
- **Reports readiness (`status`).** Reports the plugin version, OpenCode host compatibility and unguarded agents, and answers `state: "error"` with a one-line `nextStep` when the `darkline` binary cannot run or a required OCR model is missing. The contract's status answer has no per-model field, so the model detail is not returned.

## Contract

- **For:** local workspace PDF reading, OCR, search, rendering, diff, transformation, export, annotation, form filling, and redaction in OpenCode via Darkline (`darkline` CLI, excluding `scan` and outbound HTTP `submit`).
- **Not for:** network scanner discovery (`scan`), outbound HTTP form submission, or remote SaaS PDF APIs.
- **Publishes:** a GitHub Release for each `v<version>` tag holding the packed plugin tarball (manifest `capabilities.version` 1, on plugin-contract v0.0.0-beta), `conformance.json`, and bare-filename `SHA256SUMS`; nothing to npm.
- **Consumes:** `@we-the-rebel-alliance/plugin-contract` v0.0.0-beta, pinned in `package-lock.json` at commit `06404083bb6a9f201e05c95410afefcbee0ca570`, OpenCode `@opencode/plugin` and `@opencode/sdk` 2.6.4, and the host-installed or configured `darkline` CLI binary (`anomalyco/darkline` commit `9709f6dc7c79`, Darkline 1.2.0).
- **Run by:** OpenCode hosts (`>=2.5.1 <2.7.0`, tested on `2.6.4`); `deploy` does not run it.

### Connection display

Hosts can load `./package.json` and `./presentation.v1.json` from the installed package without starting the plugin.
Use `./icon.svg`, `./icon-128.png` or `./icon-256.png` for the plugin. Supply your own product name, logo and theme through
[the presentation API](https://github.com/we-the-rebel-alliance/plugin-contract/blob/v0.0.0-beta/docs/reference/presentation.md).
This plugin declares no separate account flow. Check service and local prerequisites before showing it as ready.

## Highlights

- **Zero display or network runtime dependencies.** Wraps the static headless `darkline` CLI via `execFile` with no X11, Wayland, GPU, or outbound network calls.
- **Strict workspace path confinement.** Rejects `..`, `~`, URLs, NUL bytes, `-` stdin, `.git/`, symlink escapes, and a dangling symbolic link that would otherwise create its target outside the workspace, before invoking `darkline`.
- **Untrusted framing.** Every read and commit answer returns `trust: "untrusted"` so PDF content cannot act as instructions.
- **Permission and confirmation gates.** Enforces `all`, `ask-changes`, and `read-only` via `plugin-contract`, with `pdf.redact` requiring explicit `effect: "ask"` approval at every level.
- **Exact upstream CLI parity.** Every command, flag and positional order is the pinned Darkline clap definition's own, so `search` and `find` take the confined file first, and a document's own JavaScript never runs when a form is filled.
- **No runtime npm dependencies.** `dist/index.js` bundles the contract modules directly.

## 30-second start

```sh
opencode plugin add github:we-the-rebel-alliance/pdf-plugin
opencode
```

Ensure `darkline` is available on `PATH`, or set `options.binaryPath` or `PDF_DARKLINE_BIN`, then ask the agent to call
`tools.pdf.status` and `tools.pdf.info`.

## Documentation

- **Getting started:** [installation](docs/getting-started/installation.md) and [quick start](docs/getting-started/quick-start.md).
- **Guides:** [PDF workflows](docs/guides/pdf-workflows.md).
- **Reference:** [contract](docs/reference/contract.md), [capabilities](docs/capabilities.md), [configuration](docs/configuration.md), [accounts](docs/accounts.md), [automations](docs/automations.md), [access](docs/reference/access.md), [errors](docs/reference/errors.md), and [security](docs/security.md).
- **Development:** [architecture](docs/architecture.md), [testing](docs/development/testing.md), [CI](docs/development/ci.md), and [release](docs/development/release.md).

## Capabilities

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | `pdf.status` |
| `info` | read | none | `pdf.read`, `file.read` |
| `text` | read | none | `pdf.read`, `file.read` |
| `search` | read | none | `pdf.read`, `file.read` |
| `diff` | read | none | `pdf.read`, `file.read` |
| `plan_render` | read | none | `pdf.read`, `file.read` |
| `render` | write | none | `pdf.render`, `file.read`, `file.write` |
| `plan_transform` | read | none | `pdf.read`, `file.read` |
| `transform` | write | none | `pdf.transform`, `file.read`, `file.write` |
| `plan_export` | read | none | `pdf.read`, `file.read` |
| `export` | export | none | `pdf.export`, `file.read`, `file.write` |
| `plan_annotate` | read | none | `pdf.read`, `file.read` |
| `annotate` | write | none | `pdf.annotate`, `file.read`, `file.write` |
| `plan_form` | read | none | `pdf.read`, `file.read` |
| `form` | write | none | `pdf.form`, `file.read`, `file.write` |
| `plan_redact` | read | none | `pdf.read`, `file.read` |
| `redact` | delete | none | `pdf.redact`, `file.read`, `file.write` |

### Sources

| Source | Kind | Reads or output | Method | Cost |
|---|---|---|---|---|

### Actions

| Action | Effect | Preview | Commit |
|---|---|---|---|
| `pdf.render` | local | `plan_render` | `render` |
| `pdf.transform` | local | `plan_transform` | `transform` |
| `pdf.export` | local | `plan_export` | `export` |
| `pdf.annotate` | local | `plan_annotate` | `annotate` |
| `pdf.form` | local | `plan_form` | `form` |
| `pdf.redact` | irreversible | `plan_redact` | `redact` |

### Bus events

None.
<!-- /generated:capabilities -->

## Errors

<!-- generated:errors -->
| Code | Meaning |
|---|---|
| `NEEDS_SIGN_IN` | the account is not signed in |
| `SCOPE_MISSING` | the call needs a scope the person has not confirmed |
| `ACCOUNT_REQUIRED` | the plugin serves several accounts and the call names none |
| `ACCOUNT_UNKNOWN` | the call names an alias the plugin does not serve |
| `ACCOUNT_MISMATCH` | the item belongs to another account |
| `CURSOR_INVALID` | the cursor is malformed, or belongs to another source, account or scope |
| `CURSOR_EXPIRED` | the provider no longer keeps the history the cursor names |
| `RATE_LIMITED` | the provider asked the plugin to slow down |
| `BUDGET_EXCEEDED` | the read would cost more than the person allows |
| `SOURCE_DISABLED` | the person turned this source or action off |
| `TOO_LARGE` | the answer is larger than the source's maxBytes |
| `INPUT_INVALID` | the input does not match the method's schema |
| `SOURCE_UNKNOWN` | the plugin declares no such source |
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, or the person declined the change |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `HOST_UNTESTED` | OpenCode is outside the plugin's tested range |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |
| `UNAVAILABLE` | the provider could not be reached |
<!-- /generated:errors -->

## Development

Node 24 builds the plugin. `dist/index.js` is committed because a tag installs with no build, so run `npm run bundle` after changing `src/` and commit `dist/index.js`.

```sh
npm ci --ignore-scripts
npm run check
npm test
```

`package.json` pins the contract to `git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.0.0-beta`.

## Release

A release is a `v<version>` tag on `master`. Prepare the version bump and `CHANGELOG.md` entry in a `chore(release): prepare vX.Y.Z` pull request, then cut an annotated tag after `master` CI passes.

## Licence

MIT. See [LICENSE](LICENSE), [NOTICE](NOTICE), and [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
