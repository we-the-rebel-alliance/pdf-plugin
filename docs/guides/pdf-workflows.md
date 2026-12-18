# PDF workflows

`pdf-plugin` executes Darkline (`darkline` CLI) locally inside the workspace with strict path confinement and no network egress.

## Reading and searching

- Inspect metadata, page count, outlines, forms, and layers with `info`.
- Extract plain text, Markdown, layout-preserved columns, or word coordinates with `text`, enabling `ocr: "auto"` or `"force"` for scanned documents when PP-OCR models are installed.
- Search literal text, regular expressions, or structured patterns (`email`, `phone`, `iban`, `card`, `date`, `url`) with `search`.
- Compare two PDFs with `diff`.

All read outputs return `trust: "untrusted"`.

## Preview-then-commit writes

Every file write pairs a read-only `plan_*` preview with a gated commit:

1. `plan_render` -> `render`: write page PNG/JPEG images or a contact sheet inside `outputs/pdf` (or a confined folder).
2. `plan_transform` -> `transform`: `split`, `merge`, `pages`, `rotate`, `crop`, `resize`, `compress`, `repair`, or `images_to_pdf`.
3. `plan_export` -> `export`: export to `markdown`, `text`, `docx`, or `xlsx`.
4. `plan_annotate` -> `annotate`: add annotations, stamps, page/Bates numbers, links, or metadata.
5. `plan_form` -> `form`: fill or flatten form widgets.
6. `plan_redact` -> `redact`: permanently redact matched text, patterns, or bounding boxes (`effect: "ask"`).
