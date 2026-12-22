# Architecture

`pdf-plugin` wraps Darkline's headless CLI (`darkline`) behind `plugin-contract` v0.0.0-beta:

1. **`src/index.ts`:** Validates the host (`assertHost`), parses options (`readOptions`), wires `DarklineRunner` and `createDarklineProvider`, registers all 17 methods and 6 actions via `register()`, and registers `skills/pdf/SKILL.md`.
2. **`src/confine.ts`:** Resolves every input and output path strictly within the workspace (`directory` or `projectDirectory`) using `realpathSync.native` on the nearest existing ancestor, blocking `..`, `~`, URLs, NUL bytes, `-` stdin, `.git/`, and symlink escapes. A dangling symbolic link is refused in every mode, because opening one for writing would create its target wherever it points.
3. **`src/provider/darkline.ts`:** Translates one typed request into the exact command line the pinned upstream clap definitions accept (`anomalyco/darkline@9709f6dc7c790b9cce61b83821996efe228cff5f`, `apps/cli/src/cmd/`). The confined absolute file is always the first positional, so `search FILE QUERY` and `find FILE [QUERY]` can never read a query as a path. Every handler confines a path exactly once and passes the absolute path on, so a relative `..` is never reinterpreted against a second base.
4. **`src/provider/runner.ts`:** Enforces a strict command and flag allowlist taken from those same definitions (excluding `scan` and `mcp`), passes `--flag=value` before `--`, scrubs child environment variables, bounds stdout (`maxOutputBytes`) and runtime (`timeoutMs`), and maps upstream exit statuses to contract `SourceError` codes. A command that answers with exit status 1 as a normal answer, such as `grep` finding nothing, is told apart from a failure.
5. **`src/handlers/`:** Separates read-only methods (`status`, `info`, `text`, `search`, `diff`) from preview-then-commit actions (`render`, `transform`, `export`, `annotate`, `form`, `redact`), framing all answers with `trust: "untrusted"`.

## The upstream shape the provider targets

| Method | Upstream command | Positional order |
|---|---|---|
| `info` | `info`, `outline`, `forms`, `annotations`, `layers`, `attachments`, `fonts`, `standards`, `watermarks` | `FILE` |
| `text` | `text` (`--format plain\|markdown`) or `words` | `FILE` |
| `search` | `search` / `find` / `grep` | `search FILE QUERY`, `find FILE [QUERY]`, `grep PATTERN FILE…` |
| `diff` | `diff` / `textdiff` | `A B` |
| `render` | `render` | `FILE` with `-o TEMPLATE` (`png`, `jpeg`, `webp`), `--dark-pages` and `--sheet PATH` |
| `export` | `export` | `FILE` with `--to md\|txt\|docx\|xlsx` and `--images none\|dir` |
| `annotate` | `annotate add`, `stamp`, `number`, `link add`, `metadata set`, `header-footer` | `FILE` |
| `form` | `form fill` (always with `--no-scripts`) or `form flatten` | `FILE` |
| `redact` | `redact` | `FILE` with `--text`, `--pattern`, `--regex`, `--area` |
| `transform` | `split`, `merge`, `pages`, `rotate`, `crop`, `resize`, `compress`, `repair`, `images-to-pdf`, `nup`, `booklet`, `margins`, `greyscale`, `pdfa`, `watermarks --remove`, `accessibility-repair` | the inputs, with `-o` for the result |

## Host neutrality

The plugin is host-neutral: it names no product of ours and assumes no vendor prefix. The binary is found through
`options.binaryPath`, then `PDF_DARKLINE_BIN` or `DARKLINE_BIN`, then the machine's own `PATH` and its conventional
install locations. The OCR models are found through `options.ocrModelsDir`, then `READER_OCR_MODELS`, then a folder
beside the binary (upstream's own installer convention), then the system location and the XDG cache.
