# PDF

<!-- header:start -->
<!-- header:meta {"title":"PDF","tagline_1":"Local PDF reading, OCR, search, rendering, editing and redaction via Darkline.","tagline_2":"Strictly workspace-confined and untrusted-framed for OpenCode.","strip":"plugin-contract v0.8.3 \u00b7 Darkline CLI \u00b7 zero network","licence":"MIT","lang":"TypeScript","has_release":true} -->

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
plugin-contract v0.8.3 · Darkline CLI · zero network

[Docs](https://we-the-rebel-alliance.github.io/pdf-plugin/) · [Quickstart](#30-second-start) · [Contract](docs/reference/contract.md) · [Development](#development) · [Security](https://github.com/we-the-rebel-alliance/pdf-plugin/security/policy)

</div>

<!-- header:end -->

`pdf-plugin` is a conforming OpenCode tools-only plugin on
[plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) v0.8.3 wrapping Darkline (`darkline` CLI)
for local PDF inspection, text extraction, OCR, search, rendering, comparison, transformation, export, annotation,
form filling, and redaction.

## What it does

- **Inspects PDFs (`info`).** Reports metadata, page count, dimensions, encryption, size breakdowns (`sizes`), colour inventories (`colors`), standards conformance (`standards`), outlines, forms, annotations, layers, attachments, fonts, and structured watermarks (`watermarks`).
- **Extracts text and OCR (`text`).** Extracts structured `reader.text/1`/`reader.words/1` stream records or Markdown with upstream `<!-- page N -->` page comments under the plugin's `pdf.markdown/1` schema, with `ocr: "off"`, `"auto"`, or `"force"` via local PP-OCR ONNX models (`rten`).
- **Searches and compares (`search`, `diff`).** Runs `search` for text or a regular expression, `find` for text or a checked kind (`email`, `phone`, `iban`, `card`, `date`, `url`), `grep` across several PDFs with a uniform `reader.grep/1` records envelope (including no match), and `diff` in change-list (`reader.diff/2`), visual-regions (`reader.diff/1`) or text (`reader.textdiff/1`) modes.
- **Preview-then-commit writes.** Pairs effect-free read-only `plan_*` previews with gated commits for the six actions `pdf.render`, `pdf.transform`, `pdf.export`, `pdf.annotate`, `pdf.form` and `pdf.redact`. Previews show form field values, metadata and header/footer text exactly, resolve exact render/split expansions against existing files and symbolic links (split `{n}` padding, `{start}`/`{end}`, repeated placeholders and selector counts bounded from read-only page metadata), and state overwrite intent. `export` copies content to a new workspace file, rewrites/verifies Markdown figure links and returns final workspace paths. `pdf.redact` declares `effects: ["irreversible"]` and its method `redact` is class `delete`; its preview lists every text, pattern, regular expression, area and find id it will remove and discloses hidden-copy handling (`removeHidden` defaults true here), fill colour and incomplete-result policy. Commits stage outputs in a private work directory and roll back safely on failure.
- **Reports readiness (`status`).** Reports the plugin version, OpenCode host compatibility, `darkline` binary availability, local OCR readiness and unguarded agents. It answers `state: "error"` with a one-line `nextStep` when `darkline` cannot run or the selected OCR model directory lacks a detector or recogniser. OCR is optional: a machine without an OCR model directory is still ready for ordinary reading. A ready response omits the model inventory and variant. Request OCR to check availability.
- **No sign-in.** The plugin has no accounts, declares no `accounts` capability and presents no provider sign-in; `status` always answers `accounts: []`.

## Contract

- **For:** local workspace PDF reading, OCR, search, rendering, diff, transformation, export, annotation, form filling, and redaction in OpenCode via Darkline (`darkline` CLI; network scanning and outbound HTTP form submission are excluded).
- **Not for:** network scanner discovery, outbound HTTP form submission, remote PDF services, or plain text and image editing outside PDF workflows.
- **Publishes:** a GitHub Release holding the packed plugin tarball (manifest wire `capabilities.version` 2, package version `0.0.6`, on plugin-contract v0.8.3), `conformance.json`, and bare-filename `SHA256SUMS`; nothing to npm. The release attaches no Darkline CLI archive or binary and no OCR model file.
- **Consumes:** `@we-the-rebel-alliance/plugin-contract` v0.8.3, at commit `cccf84a31421717b335bde9f7d06bf86e5a863ec` (`package-lock.json` resolves the same commit), OpenCode `@opencode/plugin` 2.6.7 and `@opencode/sdk` 2.6.7, and the host-installed or configured `darkline` CLI binary (`anomalyco/darkline` commit `9709f6dc7c79`, Darkline 1.2.0).
- **Run by:** OpenCode `2.6.7` as the supported target (`tested` is empty; other versions start and report untested status, refusing only when a required API is missing); `deploy` does not run it.

### Connection display

Hosts can load `./package.json` and `./presentation.v1.json` from the installed package without starting the plugin.
Use `./icon.svg`, `./icon-128.png` or `./icon-256.png` for the plugin. Supply your own product name, logo and theme through
[the presentation API](https://github.com/we-the-rebel-alliance/plugin-contract/blob/v0.8.3/docs/reference/presentation.md).
The sidecar stays at presentation v1. This plugin has no accounts, so it omits `connection` and hosts show no sign-in. Check the local `darkline` prerequisite through `status` before treating it as ready; optional OCR models are discovered by requesting OCR and reporting `UNAVAILABLE` when absent.

## Native assets boundary

The plugin is host-supplied native assets only: no `darkline` binary or CLI archive and no OCR model file is
distributed in the plugin tarball or attached to the GitHub Release. The host provides the pinned `darkline` CLI and
the optional FP16 PP-OCR models. [manifest/native-assets.json](manifest/native-assets.json) records every CLI archive
and executable pin, every OCR target and upstream FP32 source, the source-revision and offline verification identities,
the conversion toolchain and recipe, and the immutable upstream notice. Exact upstream licence texts and limitations
are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The verbatim upstream OCR notice is
[licenses/paddleocr-NOTICE.txt](licenses/paddleocr-NOTICE.txt); the omitted `disable_shape_infer=True` flag and pinned
conversion tool versions are recorded only in the separate
[addendum](licenses/paddleocr-NOTICE-ADDENDUM.md), leaving the upstream notice unchanged.

## Highlights

- **Zero display or network runtime dependencies.** Wraps the static headless `darkline` CLI via `execFile` with no X11, Wayland, GPU, or outbound network calls.
- **Bounded staged commits.** Each write runs in an adjacent private workspace work directory with bounded filenames, file count (5,000), aggregate bytes (2 GiB, checked against free disk space) and time (`timeoutMs`), then installs outputs with atomic no-replace hard links, identity-bound overwrite backups and rollback. Inputs are hash-checked and never overwritten in place; cross-filesystem or non-hard-link targets fail closed with a new-output or private-folder alternative, and externally changed rollback paths are preserved with an uncertain outcome and no retry.
- **Strict workspace path confinement.** Rejects `..`, `~`, URLs, NUL bytes, `-` stdin, `.git/`, symlink escapes, and a dangling symbolic link that would otherwise create its target outside the workspace, before invoking `darkline`.
- **Untrusted framing.** Every read and commit answer returns `trust: "untrusted"` so PDF content cannot act as instructions.
- **Permission gates.** Follows the contract's allow-by-default policy: under `all` every non-denied method runs under the person's OpenCode permission rules, `ask-changes` asks before mutating methods, and `read-only` denies them without a prompt. Manifest `effect: "deny"` and explicit user `ask` or `deny` rules always apply. Previews write nothing; a declined or refused commit leaves the workspace unchanged.
- **Pinned upstream command parity for the documented subset.** Every exposed command, flag and positional order follows the pinned Darkline clap definitions, so `search` and `find` take the confined file first and a document's own JavaScript never runs when a form is filled. Upstream options not listed in the action schemas or skill/docs are deliberately not exposed (e.g. export `--to json`, render layer controls, diff image files).
- **No runtime npm dependencies.** `dist/index.js` bundles the contract modules directly.

## 30-second start

```sh
opencode plugin add github:we-the-rebel-alliance/pdf-plugin#v0.0.6
opencode
```

Ensure `darkline` is available on `PATH`, or set `options.binaryPath` or `PDF_DARKLINE_BIN`, then ask the agent to call
`tools.pdf.status` and `tools.pdf.info`. No sign-in is needed.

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

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|

### Actions

| Action | Effects | Preview | Commit |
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
| `NOT_FOUND` | the requested item does not exist |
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

Node 24 builds the plugin. `dist/index.js` is committed because a tag installs with no build, so run `npm run bundle` after changing `src/` and commit `dist/index.js`. Tests use synthetic files and a strict fake `darkline` CLI that embeds the pinned clap definitions; they never call a provider or touch real accounts.

```sh
npm ci --ignore-scripts
npm run check
npm test
```

`package.json` pins the contract to `git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.8.3`.

## Release

An annotated tag `v<version>` on a green commit of `master` starts `release.yml`. See [Release](docs/development/release.md).

## Licence

MIT. See [LICENSE](LICENSE), [NOTICE](NOTICE), [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md), and the upstream
notices and licence texts under [licenses/](licenses/).
