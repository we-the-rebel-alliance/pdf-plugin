# PDF plugin

Local PDF reading, OCR, search, rendering, comparison, transformation, export, annotation, form filling, and redaction
for OpenCode via Darkline (`darkline` CLI).

- Confined strictly to workspace files (`src/confine.ts`).
- Zero network egress, no accounts and no sign-in.
- All extracted text, OCR words, and metadata carry `trust: "untrusted"`.
- Every write previews via `plan_*` before committing, stages output with bounded limits and rollback; `pdf.redact` and `pdf.export` require explicit approval.
- Manifest wire version 2 with exact host OpenCode `2.6.7`, on `plugin-contract` v0.0.0-beta.3 (`adf52f959f68bab604d8a28c457f7d60a1517986`).
