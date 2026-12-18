# Architecture

`pdf-plugin` wraps Darkline's headless CLI (`darkline`) behind `plugin-contract` v0.8.0:

1. **`src/index.ts`:** Validates the host (`assertHost`), parses options (`readOptions`), wires `DarklineRunner` and `createDarklineProvider`, registers all 17 methods and 6 actions via `register()`, and registers `skills/pdf/SKILL.md`.
2. **`src/confine.ts`:** Resolves every input and output path strictly within the workspace (`directory` or `projectDirectory`) using `realpathSync.native` on the nearest existing ancestor, blocking `..`, `~`, URLs, NUL bytes, `-` stdin, `.git/`, and symlink escapes.
3. **`src/provider/runner.ts` & `src/provider/darkline.ts`:** Enforces a strict subcommand allowlist (excluding `scan` and `mcp`), passes `--flag=value` before `--`, scrubs child environment variables, bounds stdout (`maxOutputBytes`) and runtime (`timeoutMs`), and maps exit codes to contract `SourceError` codes.
4. **`src/handlers/`:** Separates read-only methods (`status`, `pdf_info`, `pdf_text`, `pdf_search`, `pdf_diff`) from preview-then-commit actions (`render`, `transform`, `export`, `annotate`, `form`, `redact`), framing all answers with `trust: "untrusted"`.
