# PDF plugin

Local PDF reading, OCR, search, rendering, comparison, transformation, export, annotation, form filling, and redaction
for OpenCode via Darkline (`darkline` CLI).

- Confined strictly to workspace files (`src/confine.ts`).
- Zero network egress, no accounts and no sign-in.
- All extracted text, OCR words, and metadata carry `trust: "untrusted"`.
- Every write previews via `plan_*` before committing, stages output with bounded limits and rollback; `pdf.redact` is irreversible and all mutating methods follow the contract permission policy.
- Manifest wire version 2 with exact host OpenCode `2.6.7`, on `plugin-contract` v0.8.3 (`cccf84a31421717b335bde9f7d06bf86e5a863ec`).
