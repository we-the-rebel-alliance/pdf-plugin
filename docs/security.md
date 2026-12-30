# Security

`pdf-plugin` runs Darkline locally against untrusted PDF documents inside the workspace:

- **No accounts or sign-in:** the plugin requests no credentials, has no `accounts` capability and shows no sign-in.
- **Host-supplied native assets:** the plugin tarball and release contain no `darkline` binary or CLI archive and no
  OCR model file. The host provides the pinned binary and optional models, and the plugin downloads neither. Pins,
  notices and limitations are recorded in `manifest/native-assets.json` and `THIRD-PARTY-NOTICES.md`.
- **Path confinement:** `src/confine.ts` resolves every read and write path inside `workspace.directory` (or
  `workspace.projectDirectory`) using `realpathSync.native`, blocking `..`, `~`, URLs, NUL bytes, `-` stdin, `.git/`,
  symlink escapes and symbolic links at write destinations.
- **No network egress:** network scanning and outbound HTTP form submission are excluded from the provider interface
  and blocked by the runner's subcommand allowlist.
- **Subprocess isolation:** `execFile` runs without a shell, separates flags (`--flag=value`) from positional paths with
  `--`, scrubs child environment variables, and enforces `timeoutMs` (default 120 s) and `maxOutputBytes` (default
  16 MiB, stdout only).
- **Staged commits and rollback:** every write runs in an adjacent private workspace work directory with at most 5,000
  bounded filenames and 2 GiB aggregate bytes (checked against free disk space before and while darkline runs), then validates expected expanded outputs and overwrite intent against the preview before installing.
  An approved overwrite is bound to the reviewed device, inode, size, SHA-256, mtime, ctime and mode, re-checked before
  its backup is moved into the private directory and verified again there. New destinations install with atomic
  no-replace hard links; there is no cross-device copy fallback. Inputs are hash-checked, and failures roll back earlier
  changes only after quarantining a path and confirming it still holds this transaction's exact installed file. If a
  destination changed externally, rollback preserves that content and keeps the previous file in the retained private
  work directory, reports an uncertain outcome and does not retry. When a target is on another filesystem or cannot be
  installed with a hard link, the commit fails closed before changing user files; use a new output path or a private
  folder on the workspace filesystem instead (the overwrite itself is not silently disabled for verifiable targets).
  The limitation is concurrent writers to the same destination or writers holding an open descriptor to a moved
  original: the plugin cannot make another process stop writing or claim exclusive ownership of a path. It creates all
  private staging directories before moving originals, re-checks identity before and after moving a backup, records
  precise bigint inode, size, mtimeNs and ctimeNs metadata around each content hash, and at completion uses only short
  metadata sweeps. Before any user-visible mutation, private scratch output entries are cleared without following links;
  afterwards cleanup validates every held private file and installed destination before its first unlink, sweeps
  installed destinations before the final private-file metadata guard immediately preceding each unlink, refreshes
  only expected link-count ctimeNs across remaining aliases (never restamping mutable metadata or content), and
  deletes only verified known files and empty known directories; unknown entries are preserved in the retained work
  directory rather than recursively deleted. If a backup changes during rollback it is restored best-effort but stays
  reported as uncertain and available in the retained work directory. It restores third-party content whenever the path
  is free, otherwise retains it plus the previous file in the private work directory with an explicit uncertain outcome
  and actionable recovery location, and never reports success for an uncertain rollback. A private folder or unique new
  output path avoids contention. The unavoidable final-instant assumption is that no concurrent writer changes a held
  file between that final metadata guard and the following unlink or rename syscall, which cannot be prevented without
  filesystem locking; uncertain outcomes retain a `.pdf-plugin-work-*` directory and name it in the refusal, so inspect
  that directory for preserved old bytes and restore manually before retrying.
- **Untrusted data:** every read and commit answer carries `trust: "untrusted"`.
- **Preview and permission gates:** every write is previewed without side effects. Previews list exact form values,
  metadata and header/footer text within plan limits, and show overwrite intent. Under `all` every non-denied method
  runs under the person's OpenCode permission rules; `ask-changes` asks before mutating methods, `read-only` denies
  them, and a declined or refused commit leaves no output. A manifest `effect: "deny"` is always off.
- **Plan storage:** `register` keeps each preview and its result in `opencode/plugin-data/pdf/execution.sqlite` in the
  person's data folder (`$XDG_DATA_HOME`, otherwise `~/.local/share`), readable only by that person's account. It holds
  the whole preview, with form values, metadata and names and whatever the question shortens, and no sign-in token or
  key. A plan can be committed for 15 minutes, including after a restart, and the commit asks as always; a preview's
  content is deleted when its commit ends, or at the next preview or start after its 15 minutes if nobody commits it;
  its ids and times and the answer of a successful commit stay for at least seven days, and a commit with an unknown
  outcome stays on record without the content, so nothing runs twice.
