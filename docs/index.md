# PDF plugin

Local PDF reading, OCR, search, rendering, comparison, transformation, export, annotation, form filling, and redaction
for OpenCode via Darkline (`darkline` CLI).

- Confined strictly to workspace files (`src/confine.ts`).
- Zero network egress (`scan` and outbound HTTP submission excluded).
- All extracted text, OCR words, and metadata carry `trust: "untrusted"`.
- Every write previews via `plan_*` before committing under `plugin-contract` v0.9.0 (`d4a0d0db5b48e06d883555ab9fb39ba94e6c692a`).
