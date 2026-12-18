# Security

`pdf-plugin` runs Darkline locally against untrusted PDF documents inside the workspace:

- **Path confinement:** `src/confine.ts` resolves every read and write path inside `workspace.directory` (or `workspace.projectDirectory`) using `realpathSync.native`, blocking `..`, `~`, URLs, NUL bytes, `-` stdin, `.git/`, and symlink escapes.
- **No network egress:** `scan` (mDNS/eSCL) and outbound HTTP form `submit` are excluded from the provider interface and blocked by the runner's subcommand allowlist.
- **Subprocess isolation:** `execFile` runs without a shell, separates flags (`--flag=value`) from positional paths with `--`, scrubs child environment variables, and enforces `timeoutMs` and `maxOutputBytes`.
- **Untrusted data:** Every response carries `trust: "untrusted"`, and irreversible redaction (`pdf.redact`) enforces `effect: "ask"` confirmation.
