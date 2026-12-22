# PDF plugin

Local PDF reading, OCR, search, rendering, comparison, transformation, export, annotation, form filling, and redaction
for OpenCode via Darkline (`darkline` CLI).

- Confined strictly to workspace files (`src/confine.ts`).
- Zero network egress (`scan` and outbound HTTP submission excluded).
- All extracted text, OCR words, and metadata carry `trust: "untrusted"`.
- Every write previews via `plan_*` before committing under `plugin-contract` v0.0.0-beta (`06404083bb6a9f201e05c95410afefcbee0ca570`).
