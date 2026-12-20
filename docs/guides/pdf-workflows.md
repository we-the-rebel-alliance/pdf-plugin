# PDF workflows

`pdf-plugin` executes Darkline (`darkline` CLI) locally inside the workspace with strict path confinement and no network egress.

## Reading and searching

- Inspect metadata, page count, size breakdowns (`sizes`), colour inventories (`colors`), standards conformance (`standards`), outlines, forms, layers, and watermarks with `info`.
- Extract plain text, Markdown, layout-preserved columns, or word coordinates with `text`, enabling `ocr: "auto"` or `"force"` for scanned documents when PP-OCR models are installed.
- Search literal text, regular expressions, or structured patterns (`email`, `phone`, `iban`, `card`, `date`, `url`) with `search`.
- Compare two PDFs with `diff`.

All read outputs return `trust: "untrusted"`.

## Preview-then-commit writes

Every file write pairs a read-only `plan_*` preview with a gated commit:

1. `plan_render` -> `render`: write one PNG, JPEG, or WebP image per page from a template such as `outputs/pdf/page-{page}.png` (optionally with `darkPages: true`), and a contact sheet with `sheet`.
2. `plan_transform` -> `transform`: `split`, `merge`, `pages`, `rotate`, `crop`, `resize`, `compress` (with optional `linearize`), `repair`, `images_to_pdf`, `nup`, `booklet`, `margins`, `greyscale`, `pdfa` (`checkOnly` reports PDF/A-2b preflight without writing), `remove_watermarks`, or `accessibility_repair`. `resize` takes a `size` such as `a4`; `compress` takes `quality` from 1 to 100 together with `images`; `repair` with `checkOnly` reports without writing.
3. `plan_export` -> `export`: export with `to` set to `md`, `txt`, `docx` or `xlsx`, and `images` set to `dir` or `none`.
4. `plan_annotate` -> `annotate`: add annotations, stamps, page/Bates numbers, 6-slot headers and footers (`header_footer`), links, or metadata.
5. `plan_form` -> `form`: fill or flatten form widgets (and optionally `annotations: true` when flattening). A filled document's own JavaScript never runs.
6. `plan_redact` -> `redact`: permanently redact text, checked pattern kinds, regular expressions and areas
   (`effect: "ask"`). The preview lists every target it will remove.
