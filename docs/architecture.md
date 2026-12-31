# Architecture

`pdf-plugin` wraps Darkline's headless CLI (`darkline`) behind `plugin-contract` v0.8.4 with manifest wire version
2 and exact host support for OpenCode `2.6.7`:

1. **`src/index.ts`:** Validates the host (`assertHost`), parses options (`readOptions`), wires `DarklineRunner` and
   `createDarklineProvider`, registers all 17 methods and 6 actions via `register()`, and registers
   `skills/pdf/SKILL.md`. The plugin is account-free and presents no sign-in.
2. **`src/confine.ts`:** Resolves every input and output path strictly within the workspace (`directory` or
   `projectDirectory`) using `realpathSync.native` on the nearest existing ancestor, blocking `..`, `~`, URLs, NUL
   bytes, `-` stdin, `.git/`, and symlink escapes. A dangling symbolic link is refused in every mode, because opening
   one for writing would create its target wherever it points.
3. **`src/provider/darkline.ts`:** Translates one typed request into the exact command line the pinned upstream clap
   definitions accept (`anomalyco/darkline@f6120199e37b985e54ac7d2f604cccb632c9f616`, `apps/cli/src/cmd/`). The confined
   absolute file is always the first positional, so `search FILE QUERY` and `find FILE [QUERY]` can never read a query
   as a path. Every handler confines a path exactly once and passes the absolute path on, so a relative `..` is never
   reinterpreted against a second base.
4. **`src/provider/runner.ts`:** Enforces a strict command and flag allowlist limited to what this provider sends,
   taken from those same definitions (excluding network scanning and outbound submission), passes `--flag=value` before
   `--`, scrubs child environment variables, bounds stdout (`maxOutputBytes`) and runtime (`timeoutMs`), and maps
   upstream exit statuses to contract
   `SourceError` codes while preserving structured `reader.error/1` code, message, confined file and hint without raw
   argv. Stream commands (`text`, `words`, `grep`, `hidden`) parse strict NDJSON into one uniform `{schema, records}` envelope;
   other JSON commands require one object with the command's expected schema. A command that answers with exit status 1
   as a normal answer, such as `grep` finding nothing, is told apart from a failure and returns an empty records array.
5. **`src/validation.ts` and `src/handlers/`:** Validate every request in one place for previews and provider commits,
   resolve bounded template expansions against existing files and symbolic links, freeze input and overwrite evidence by
   device, inode, size, SHA-256, mtime, ctime and mode, mirror upstream split expansion (`{n}` padding, `{start}`/`{end}`,
   repeated placeholders, real selectors), BCP 47 language tags, header/footer slot handling, redaction areas/options and
   render/export controls, and enforce preview value and line limits. Handlers separate read-only methods (`status`,
   `info`, `text`, `search`, `diff`) from preview-then-commit actions (`render`, `transform`, `export`, `annotate`,
   `form`, `redact`), framing all answers with `trust: "untrusted"`. Split previews read page metadata read-only to bound
   expected parts and names without writing files, and freeze the exact split page count, names, source pages and digest
   in the plan review so commit refuses a changed count even when input bytes are unchanged.
6. **`src/provider/staging.ts`:** Runs every write in an adjacent private workspace work directory with bounded
   filenames, 5,000 files, 2 GiB aggregate bytes (checked against free disk space) and the `timeoutMs` budget. It verifies previewed inputs before
   running, validates actual expanded outputs against the preview review, prepares all private backup/quarantine
   directories before moving originals, re-verifies and moves approved overwrites into a private backup, installs outputs
   with atomic no-replace hard links (no cross-device copy fallback), records precise bigint inode/size/mtimeNs/ctimeNs
   metadata around every content hash, verifies completion with short opposite-order metadata sweeps instead of heavy
   re-reads, validates every held private file and installed destination before the first cleanup unlink, sweeps
   installed destinations before the final private-file guard immediately preceding each removal, refreshes only
   expected link-count ctimeNs across remaining hard-link aliases without restamping mutable metadata or content, and
   after user mutation deletes only known files and empty known directories (unknown entries are preserved, never
   recursively deleted). Rollback quarantines and
   verifies only its exact installed file, retaining uncertain evidence in the private work directory with actionable
   recovery guidance and no automatic retry. Writers holding an open descriptor to moved or quarantined content are
   re-checked and preserved as an uncertain outcome rather than silently discarded.

## Action effects and reversibility

The five local actions `pdf.render`, `pdf.transform`, `pdf.export`, `pdf.annotate` and `pdf.form` declare
`effects: ["local"]` and `reversible: false`, because the plugin exposes no tested undo action. `pdf.redact` declares
`effects: ["irreversible"]` and `reversible: false`. Every commit method is mutating, so all six ask under
`ask-changes` and are denied under `read-only`; under `all` they follow the contract's allow-by-default policy and the
person's OpenCode permission rules. No method declares `effect: "ask"`.

## The upstream shape the provider targets

| Method | Upstream command | Positional order |
|---|---|---|
| `info` | `info`, `outline`, `forms`, `annotations`, `layers`, `attachments`, `fonts`, `standards`, `watermarks`, `hidden`, `signatures`, `links`, `scripts`, `images`, `models`, `blocks`, `scale show`, `takeoff` | `FILE` |
| `text` | `text` (`--format plain\|markdown`) or `words` | `FILE` |
| `search` | `search` / `find` / `grep` | `search FILE QUERY`, `find FILE [QUERY]`, `grep PATTERN FILE...` |
| `diff` | `diff` / `textdiff` | `A B` |
| `render` | `render` | `FILE` with `-o TEMPLATE` (`png`, `jpeg`, `webp`), `--dark-pages` and `--sheet PATH` |
| `export` | `export` | `FILE` with `--to md\|txt\|docx\|xlsx` and `--images none\|dir` |
| `annotate` | `annotate add`, `stamp`, `number`, `link add`, `metadata set`, `header-footer` | `FILE` |
| `form` | `form fill` (always with `--no-scripts`) or `form flatten` | `FILE` |
| `redact` | `redact` | `FILE` with `--text`, `--pattern`, `--regex`, `--area`, `--id` |
| `transform` | `split`, `merge`, `pages`, `rotate`, `crop`, `resize`, `compress`, `repair`, `images-to-pdf`, `nup`, `booklet`, `margins`, `greyscale`, `pdfa`, `watermarks --remove`, `accessibility-repair` | the inputs, with `-o` for the result |
| `transform` | `overlay`, `replace-pages --match=label` | `ORIGINAL REVISED` with `-o` for the result |
| `transform` | `edit-table --cell`, `measure add --kind=length` | `FILE` with `-o` for the result |

## Host neutrality

The plugin is host-neutral: it names no product of ours and assumes no vendor prefix. The binary is found through
`options.binaryPath`, then `PDF_DARKLINE_BIN` or `DARKLINE_BIN`, then the machine's own `PATH` and its conventional
install locations. The OCR models are found through `options.ocrModelsDir`, then `READER_OCR_MODELS`, then a folder
beside the binary (upstream's own installer convention), then the system location and the XDG cache.
