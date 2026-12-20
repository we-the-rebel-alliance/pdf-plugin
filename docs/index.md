# PDF plugin

Local PDF reading, OCR, search, rendering, comparison, transformation, export, annotation, form filling, and redaction
for OpenCode via Darkline (`darkline` CLI).

- Confined strictly to workspace files (`src/confine.ts`).
- Zero network egress (`scan` and outbound HTTP submission excluded).
- All extracted text, OCR words, and metadata carry `trust: "untrusted"`.
- Every write previews via `plan_*` before committing under `plugin-contract` v0.10.0 (`2b82d278d07186852382fba26b51f974f3529466`).
