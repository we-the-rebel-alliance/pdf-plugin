/**
 * Shared JSON Schemas for `pdf-plugin` methods and actions. Every action input property carries a `title` and clear
 * description so a host can render a human confirmation prompt directly from the schema, and every property is one the
 * pinned upstream `darkline` clap definition actually accepts.
 */
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import { INFO_SECTIONS } from "../provider/types.ts"

export const EMPTY_INPUT = {
  type: "object",
  properties: {},
  additionalProperties: false,
} as const satisfies JsonSchema

export { COMMIT_INPUT }

export const UNTRUSTED_DATA_OUTPUT = {
  type: "object",
  properties: {
    trust: { type: "string", enum: [TRUST] },
  },
  required: ["trust"],
  additionalProperties: true,
} as const satisfies JsonSchema

export const PDF_INFO_INPUT = {
  type: "object",
  properties: {
    file: { type: "string", minLength: 1, title: "PDF file", description: "Workspace path to the PDF file." },
    sections: {
      type: "array",
      title: "Sections",
      description: "Select sections. Include info explicitly for metadata. Hidden text is reported by page; signatures do not establish signer trust. Scale and takeoff inspect drawing measurements.",
      items: {
        type: "string",
        enum: INFO_SECTIONS,
      },
      minItems: 1,
      maxItems: INFO_SECTIONS.length,
    },
    sizes: { type: "boolean", title: "Size breakdown", description: "Include object size breakdown by category (info section)." },
    colors: { type: "boolean", title: "Colour inventory", description: "Include colour space inventory and annotation counts (info section)." },
    standards: { type: "boolean", title: "Standards summary", description: "Include PDF/A and PDF/UA conformance checks in info." },
  },
  required: ["file"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const PDF_TEXT_INPUT = {
  type: "object",
  properties: {
    file: { type: "string", minLength: 1, title: "PDF file", description: "Workspace path to the PDF file." },
    pages: { type: "string", minLength: 1, title: "Pages", description: 'Optional 1-based pages such as "1-3,5" or "all".' },
    format: {
      type: "string",
      enum: ["plain", "markdown", "words"],
      title: "Format",
      description: "Plain text, Markdown, or word boxes with coordinates.",
    },
    layout: { type: "boolean", title: "Preserve layout", description: "Keep columns and indentation when reading plain text." },
    ocr: { type: "string", enum: ["off", "auto", "force"], title: "OCR mode", description: "When to run local OCR on scanned pages or images." },
    lang: {
      type: "array",
      title: "OCR languages",
      description: "Optional BCP-47 language hints for OCR, such as en or ja.",
      items: { type: "string", minLength: 1 },
      maxItems: 8,
    },
    fast: { type: "boolean", title: "Fast OCR", description: "Use faster, lower-resolution OCR models." },
    dpi: { type: "number", minimum: 72, maximum: 600, title: "OCR DPI", description: "Render resolution used during OCR." },
  },
  required: ["file"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const PDF_SEARCH_INPUT = {
  type: "object",
  properties: {
    mode: { type: "string", enum: ["search", "find", "grep"], title: "Search mode", description: "search (one PDF), find (one PDF, text or a checked kind), or grep (many PDFs)." },
    files: {
      type: "array",
      title: "PDF files",
      description: "One or more workspace PDF paths. search and find read the first; grep reads them all.",
      items: { type: "string", minLength: 1 },
      minItems: 1,
      maxItems: 100,
    },
    query: {
      type: "string",
      minLength: 1,
      maxLength: 4096,
      title: "Query",
      description: "The words to find, or with regex a regular expression. grep is regex unless regex is false.",
    },
    pattern: { type: "string", enum: ["email", "phone", "iban", "card", "date", "url"], title: "Pattern kind", description: "A checked kind of text for find instead of a query." },
    regex: {
      type: "boolean",
      title: "Regular expression",
      description: "Treat the query as a regular expression. grep searches by regex by default, so set false for literal text.",
    },
    pages: { type: "string", minLength: 1, title: "Pages", description: 'Optional 1-based pages such as "1-5".' },
    ocr: { type: "string", enum: ["off", "auto", "force"], title: "OCR mode", description: "Run local OCR before searching scanned pages. search only." },
    detail: { type: "string", enum: ["count", "ids", "text"], title: "Detail", description: "What find says about each match: a count, ids, or text with context." },
    max: { type: "integer", minimum: 1, maximum: 1_000_000, title: "Most matches", description: "The most matches find lists." },
  },
  required: ["mode", "files"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const PDF_DIFF_INPUT = {
  type: "object",
  properties: {
    left: { type: "string", minLength: 1, title: "Left PDF", description: "Workspace path to the first PDF." },
    right: { type: "string", minLength: 1, title: "Right PDF", description: "Workspace path to the second PDF." },
    mode: {
      type: "string",
      enum: ["changes", "visual", "text"],
      title: "Diff mode",
      description: "changes (reader.diff/2 change list, default), visual (reader.diff/1 page regions; no diff image files), or text (textdiff).",
    },
    textOnly: { type: "boolean", title: "Text diff only", description: "Alias for mode text: compare text page by page without a pixel diff." },
    pages: { type: "string", minLength: 1, title: "Pages", description: "1-based pages for visual or text diff; the change-list mode takes no page selection." },
    pagesB: { type: "string", minLength: 1, title: "Pages in right PDF", description: "Optional 1-based pages of the right PDF for visual or text diff." },
    dpi: { type: "number", minimum: 1, maximum: 2400, title: "Visual diff DPI", description: "Rendering resolution for mode visual." },
    threshold: { type: "integer", minimum: 0, maximum: 255, title: "Pixel threshold", description: "Channel difference that counts as changed for mode visual." },
    minPixels: { type: "integer", minimum: 0, title: "Minimum changed pixels", description: "Ignore changed regions smaller than this for mode visual." },
    ignoreCase: { type: "boolean", title: "Ignore case", description: "Compare text ignoring case for changes or text mode." },
    ignorePunctuation: { type: "boolean", title: "Ignore punctuation", description: "Mode changes: compare letters, digits and spaces only." },
    noGraphics: { type: "boolean", title: "Skip graphics compare", description: "Mode changes: do not compare pages with little text by pixels." },
    noForms: { type: "boolean", title: "Skip forms compare", description: "Mode changes: do not compare form values." },
    annotations: { type: "boolean", title: "Compare annotations", description: "Mode changes: compare annotations by type, place and contents." },
    anchors: { type: "boolean", title: "Include anchors", description: "Mode changes: include matched-line anchors." },
    context: { type: "integer", minimum: 0, title: "Context lines", description: "Mode text: lines of context around changes." },
    exact: { type: "boolean", title: "Exact whitespace", description: "Mode text: compare whitespace exactly." },
  },
  required: ["left", "right"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const RENDER_INPUT = {
  type: "object",
  properties: {
    file: { type: "string", minLength: 1, title: "PDF file", description: "Workspace path to the PDF file." },
    output: {
      type: "string",
      minLength: 1,
      title: "Output template",
      description: 'Workspace path for the images, with {page} and {stem} as placeholders in the final filename only, such as "outputs/pdf/page-{page}.png". Existing matching outputs and overwrites are checked at preview and commit; extensions are kept exactly as given.',
    },
    sheet: { type: "string", minLength: 1, title: "Contact sheet", description: "Optional workspace path for one contact sheet image of the pages." },
    pages: { type: "string", minLength: 1, title: "Pages", description: 'Optional 1-based pages such as "1-3".' },
    format: { type: "string", enum: ["png", "jpeg", "jpg", "webp"], title: "Image format", description: "Image format (png, jpeg/jpg, or webp); omitted, it follows each output extension (jpg/jpeg/webp, else png)." },
    dpi: { type: "number", minimum: 36, maximum: 600, title: "DPI", description: "Render resolution in dots per inch; conflicts with scale, width, height and thumbnail." },
    scale: { type: "number", minimum: 0.1, maximum: 8, title: "Scale", description: "Pixels per point (1 is 72 DPI); conflicts with dpi, width, height and thumbnail." },
    width: { type: "integer", minimum: 1, maximum: 100000, title: "Width", description: "Output width in pixels; conflicts with scale, dpi, height and thumbnail." },
    height: { type: "integer", minimum: 1, maximum: 100000, title: "Height", description: "Output height in pixels; conflicts with scale, dpi, width and thumbnail." },
    thumbnail: { type: "integer", minimum: 16, maximum: 4096, title: "Thumbnail size", description: "Fit each page in a square of this many pixels; conflicts with scale, dpi, width and height." },
    region: { type: "string", minLength: 1, title: "Region", description: "Only this region, x,y,w,h in page points from the top-left." },
    noAnnotations: { type: "boolean", title: "No annotations", description: "Leave out annotation appearances (form fields, stamps)." },
    quality: { type: "integer", minimum: 1, maximum: 100, title: "Image quality", description: "Lossy image quality from 1 to 100." },
    darkPages: { type: "boolean", title: "Dark pages", description: "Render light text on dark paper without modifying the PDF." },
    background: { type: "string", minLength: 1, title: "Paper colour", description: 'Page colour: "white", "transparent" or #rrggbb.' },
    columns: { type: "integer", minimum: 1, maximum: 64, title: "Sheet columns", description: "Columns of the contact sheet." },
  },
  required: ["file", "output"],
  additionalProperties: false,
} as const satisfies JsonSchema

const index = (title: string) => ({ type: "integer", minimum: 1, maximum: 2147483647, title, description: `1-based ${title.toLowerCase()} number.` }) as const
const coordinate = (title: string) => ({ type: "number", minimum: 0, maximum: 1000000, title, description: `${title} in page points from the top left.` }) as const

export const TRANSFORM_INPUT = {
  type: "object",
  properties: {
    op: {
      type: "string",
      enum: [
        "split",
        "merge",
        "overlay",
        "replace_pages",
        "edit_cell",
        "measure_length",
        "pages",
        "rotate",
        "crop",
        "resize",
        "compress",
        "repair",
        "images_to_pdf",
        "nup",
        "booklet",
        "margins",
        "greyscale",
        "pdfa",
        "remove_watermarks",
        "accessibility_repair",
      ],
      title: "Transform operation",
      description: "Which PDF transformation to apply.",
    },
    files: {
      type: "array",
      title: "Input files",
      description: "For overlay and replace_pages pass exactly [original, revised]. Merge and images_to_pdf accept several files. Other operations take one.",
      items: { type: "string", minLength: 1 },
      minItems: 1,
      maxItems: 100,
    },
    outPath: {
      type: "string",
      minLength: 1,
      title: "Output path",
      description: "The result path; for split a final-filename template with {n}, {start}, {end}, {stem} (default {stem}-{n}.pdf; placeholders may repeat); omitted for repair or pdfa with checkOnly.",
    },
    cell: {
      type: "object",
      title: "Table cell",
      description: "For edit_cell, replace the text of one detected cell. Check the table layout before committing.",
      properties: {
        page: index("Page"), table: index("Table"), row: index("Row"), column: index("Column"),
        text: { type: "string", minLength: 1, maxLength: 300, title: "Replacement text", description: "The new cell value on one line." },
      },
      required: ["page", "table", "row", "column", "text"],
      additionalProperties: false,
    },
    length: {
      type: "object",
      title: "Length measurement",
      description: "For measure_length, add a dimension between two distinct points. The drawing scale takes precedence over unit.",
      properties: {
        page: index("Page"), x1: coordinate("Start X"), y1: coordinate("Start Y"), x2: coordinate("End X"), y2: coordinate("End Y"),
        unit: { type: "string", enum: ["pt", "in", "ft", "mm", "cm", "m", "yd"], title: "Unit", description: "Unit for a page without a drawing scale." },
      },
      required: ["page", "x1", "y1", "x2", "y2", "unit"],
      additionalProperties: false,
    },
    pages: { type: "string", minLength: 1, title: "Pages", description: "1-based pages to act on." },
    degrees: { type: "integer", title: "Rotation degrees", description: "Degrees, a multiple of 90; negative turns counter-clockwise." },
    absolute: { type: "boolean", title: "Set rotation", description: "Set the rotation to degrees instead of adding to it." },
    box: { type: "string", minLength: 1, title: "Box", description: "The visible area in page points, x,y,w,h." },
    size: { type: "string", minLength: 1, title: "Page size", description: 'The new paper for resize: "a4", "letter" or "210x297mm".' },
    center: { type: "boolean", title: "Centre content", description: "Keep the content at its size, centred, instead of scaling it to fit." },
    quality: { type: "integer", minimum: 1, maximum: 100, title: "Image quality", description: "JPEG quality for compress, 1 to 100; needs images." },
    images: { type: "boolean", title: "Recompress images", description: "Also re-encode images when compressing, keeping each only when smaller." },
    maxDpi: { type: "number", minimum: 36, maximum: 600, title: "Highest resolution", description: "With images, the highest resolution images keep, as drawn." },
    linearize: { type: "boolean", title: "Linearise PDF", description: "For compress, write a linearised PDF for fast web view." },
    checkOnly: { type: "boolean", title: "Check only", description: "For repair or pdfa, check and report without writing anything." },
    every: { type: "integer", minimum: 0, title: "Pages per part", description: "Split a new file every N pages (0 is treated as 1); conflicts with at and ranges." },
    ranges: { type: "string", minLength: 1, title: "Ranges", description: "One part per semicolon-separated range, such as 1-3;4,6;7-; conflicts with every and at." },
    at: { type: "string", minLength: 1, title: "Split at pages", description: "Start a new part at each of these pages, such as 5,10; conflicts with every and ranges." },
    deletePages: { type: "string", minLength: 1, title: "Delete pages", description: "Pages to leave out when reordering." },
    reverse: { type: "boolean", title: "Reverse", description: "Reverse the page order." },
    pageSize: { type: "string", minLength: 1, title: "Image page size", description: 'For images_to_pdf: "fit", "a4", "letter" or WxH in points.' },
    margin: { type: "number", minimum: 0, title: "Margin", description: "Margin in points." },
    landscape: { type: "boolean", title: "Landscape", description: "Swap the width and height of a fixed sheet or page size." },
    outline: { type: "string", enum: ["keep", "files", "none"], title: "Outline", description: "What happens to the outline in the result." },
    perSheet: { type: "integer", enum: [2, 4, 6, 9, 16], title: "Pages per sheet", description: "For nup, pages per sheet (2, 4, 6, 9, or 16)." },
    sheet: { type: "string", minLength: 1, title: "Sheet size", description: 'For nup or booklet: "a4", "letter", or WxH.' },
    order: { type: "string", enum: ["row", "col", "rtl"], title: "Grid order", description: "For nup, cell placement order: row, col, or rtl." },
    gutter: { type: "number", minimum: 0, title: "Gutter", description: "Space between imposed cells or pages, in points." },
    noAutoRotate: { type: "boolean", title: "Keep orientation", description: "For nup, do not rotate source pages to fit cells." },
    rtl: { type: "boolean", title: "Right-to-left binding", description: "For booklet, lay out for right-to-left binding." },
    top: { type: "number", minimum: 0, title: "Top margin", description: "For margins, space added above each page in points." },
    right: { type: "number", minimum: 0, title: "Right margin", description: "For margins, space added on the right of each page in points." },
    bottom: { type: "number", minimum: 0, title: "Bottom margin", description: "For margins, space added below each page in points." },
    left: { type: "number", minimum: 0, title: "Left margin", description: "For margins, space added on the left of each page in points." },
    all: { type: "number", minimum: 0, title: "All margins", description: "For margins, space added on all four sides in points." },
    centre: { type: "boolean", title: "Centre page", description: "For margins, keep content centred in the expanded page." },
    noMarkup: { type: "boolean", title: "Keep markup colour", description: "For greyscale, leave annotations and markup in colour." },
    remove: { type: "string", minLength: 1, title: "Watermark IDs", description: 'For remove_watermarks, comma-separated IDs or "all".' },
    title: { type: "string", title: "Document title", description: "For accessibility_repair, set Info /Title and XMP dc:title." },
    lang: { type: "string", minLength: 1, maxLength: 300, title: "Document language", description: "For accessibility_repair, a BCP 47 language tag such as en or de-DE (2-3 letter primary, 1-8 alphanumeric subtags)." },
    alts: {
      type: "array",
      title: "Figure alt text",
      description: 'For accessibility_repair, "PAGE:INDEX=TEXT" entries (1-based; spaces around the numbers are allowed and text after the first = is preserved exactly). Preview limit: 32 entries, 300 characters each, no control characters.',
      items: { type: "string", minLength: 1 },
      maxItems: 32,
    },
    decoratives: {
      type: "array",
      title: "Decorative figures",
      description: 'For accessibility_repair, "PAGE:INDEX" entries (1-based; spaces around the numbers are allowed). Preview limit: 32 entries, 300 characters each, no control characters.',
      items: { type: "string", minLength: 1 },
      maxItems: 32,
    },
    noAuto: { type: "boolean", title: "Skip automatic fixes", description: "For accessibility_repair, apply only explicit title, lang, or figure fixes." },
  },
  required: ["op", "files"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const EXPORT_INPUT = {
  type: "object",
  properties: {
    file: { type: "string", minLength: 1, title: "PDF file", description: "Workspace path to the source PDF." },
    to: { type: "string", enum: ["md", "txt", "docx", "xlsx"], title: "Export format", description: "Markdown, plain text, Word or Excel. Upstream --to json is not exposed by this plugin." },
    outPath: { type: "string", minLength: 1, title: "Output path", description: "Workspace destination file path." },
    pages: { type: "string", minLength: 1, title: "Pages", description: "Optional 1-based pages to export." },
    images: { type: "string", enum: ["none", "dir"], title: "Figures", description: 'Save figures in a folder beside the output ("dir"), or leave them out ("none").' },
    imagesDir: { type: "string", minLength: 1, title: "Images folder", description: "The folder for figures, instead of NAME_images beside the output." },
    pageMarkers: { type: "boolean", title: "Page markers", description: "Write an HTML page marker before each page of Markdown." },
    frontMatter: { type: "boolean", title: "Front matter", description: "Markdown: YAML front matter from document metadata." },
    textMode: { type: "string", enum: ["paragraphs", "lines", "layout"], title: "Text mode", description: "Plain-text layout." },
    pageBreaks: { type: "string", enum: ["none", "ff"], title: "Page breaks", description: "Between pages in plain text (ff inserts form feeds)." },
    keepFurniture: { type: "boolean", title: "Keep furniture", description: "Keep running heads, feet and page numbers." },
    tables: { type: "string", enum: ["auto", "lattice", "stream", "none"], title: "Tables", description: "Which tables to look for." },
    sheets: { type: "string", enum: ["table", "page", "document"], title: "Excel sheets", description: "Which tables an Excel sheet holds." },
    ocr: { type: "string", enum: ["off", "auto", "force"], title: "OCR mode", description: "Recognise text in scanned pages first." },
    lang: { type: "array", title: "OCR languages", description: "Optional BCP-47 language hints.", items: { type: "string", minLength: 1 }, maxItems: 8 },
    fast: { type: "boolean", title: "Fast OCR", description: "Use faster, lower-resolution OCR models." },
    dpi: { type: "number", minimum: 72, maximum: 600, title: "OCR DPI", description: "Render resolution for OCR." },
  },
  required: ["file", "to", "outPath"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const ANNOTATE_INPUT = {
  type: "object",
  properties: {
    op: { type: "string", enum: ["annotate", "stamp", "number", "link", "metadata", "header_footer"], title: "Operation", description: "Which annotation, numbering, link, metadata, or header/footer change to make." },
    file: { type: "string", minLength: 1, title: "PDF file", description: "Workspace path to the source PDF." },
    outPath: { type: "string", minLength: 1, title: "Output path", description: "Workspace destination PDF path." },
    page: { type: "integer", minimum: 1, title: "Page", description: "The 1-based page for an annotation or link." },
    type: {
      type: "string",
      // Only the marks this plugin's flags can place: a line, arrow, polygon or polyline needs --from, --to or
      // --points and an ink mark needs --points, none of which this action exposes, so offering them would promise
      // a mark that could only ever be refused.
      enum: ["highlight", "underline", "strike", "squiggly", "note", "square", "circle", "caret", "freetext"],
      title: "Annotation type",
      description: "The kind of markup to add: a text mark, a note, a shape, a caret or a text box.",
    },
    box: { type: "string", minLength: 1, title: "Box", description: "The area in page points, x,y,w,h, such as 72,96,200,20." },
    text: { type: "string", minLength: 1, maxLength: 300, title: "Text", description: "The stamp words, or an annotation's note; listed exactly in the preview." },
    color: { type: "string", minLength: 1, title: "Colour", description: "A colour name or #rrggbb." },
    fill: { type: "string", minLength: 1, title: "Fill", description: "The interior of a shape: a colour name or #rrggbb." },
    opacity: { type: "number", minimum: 0, maximum: 1, title: "Opacity", description: "From 0 (invisible) to 1 (opaque)." },
    size: { type: "number", minimum: 1, title: "Type size", description: "Font size in points." },
    rotate: { type: "number", title: "Rotation", description: "Degrees counter-clockwise." },
    diagonal: { type: "boolean", title: "Diagonal watermark", description: "A large, light, 45 degree watermark across the page centre." },
    under: { type: "boolean", title: "Beneath content", description: "Draw beneath the page content." },
    position: { type: "string", minLength: 1, title: "Position", description: "top-left, top, top-right, left, center, right, bottom-left, bottom or bottom-right." },
    uri: { type: "string", minLength: 1, title: "Link URI", description: "The address a link opens." },
    gotoPage: { type: "integer", minimum: 1, title: "Link page", description: "A page of this document a link goes to." },
    dest: { type: "string", minLength: 1, title: "Destination", description: "A named destination a link goes to." },
    start: { type: "integer", minimum: 1, title: "Start number", description: "The first page number." },
    bates: { type: "string", minLength: 1, title: "Bates prefix", description: "Bates numbering: this prefix and a zero-padded number." },
    digits: { type: "integer", minimum: 1, maximum: 12, title: "Bates digits", description: "Digits of a Bates number." },
    numberFormat: { type: "string", minLength: 1, title: "Number label", description: "The label: {n} the number, {pages} the page count, {page} the physical page." },
    title: { type: "string", maxLength: 300, title: "Title", description: "The document title; listed exactly in the preview." },
    author: { type: "string", maxLength: 300, title: "Author", description: "The document author; listed exactly in the preview." },
    subject: { type: "string", maxLength: 300, title: "Subject", description: "The document subject; listed exactly in the preview." },
    keywords: { type: "string", maxLength: 300, title: "Keywords", description: "The document keywords; listed exactly in the preview." },
    topLeft: { type: "string", maxLength: 300, title: "Top-left text", description: "For header_footer, text at the top left; listed exactly in the preview (supports {page}, {pages}, {date}, {title}, {file})." },
    topCenter: { type: "string", maxLength: 300, title: "Top-centre text", description: "For header_footer, text at the top centre; listed exactly in the preview." },
    topRight: { type: "string", maxLength: 300, title: "Top-right text", description: "For header_footer, text at the top right; listed exactly in the preview." },
    bottomLeft: { type: "string", maxLength: 300, title: "Bottom-left text", description: "For header_footer, text at the bottom left; listed exactly in the preview." },
    bottomCenter: { type: "string", maxLength: 300, title: "Bottom-centre text", description: "For header_footer, text at the bottom centre; listed exactly in the preview." },
    bottomRight: { type: "string", maxLength: 300, title: "Bottom-right text", description: "For header_footer, text at the bottom right; listed exactly in the preview." },
    date: { type: "string", minLength: 1, title: "Date label", description: "For header_footer, date string for {date} (default today YYYY-MM-DD)." },
    margin: { type: "number", minimum: 0, title: "Edge margin", description: "For header_footer, distance from the page edge in points." },
    skipFirst: { type: "boolean", title: "Skip first page", description: "For header_footer, leave page 1 without headers or footers." },
  },
  required: ["op", "file", "outPath"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const FORM_INPUT = {
  type: "object",
  properties: {
    op: { type: "string", enum: ["fill", "flatten"], title: "Form operation", description: "Fill field values, or bake their appearances into the page." },
    file: { type: "string", minLength: 1, title: "PDF file", description: "Workspace path to the source PDF." },
    outPath: { type: "string", minLength: 1, title: "Output path", description: "Workspace destination PDF path." },
    fields: {
      type: "object",
      title: "Field values",
      description: "Form field names mapped to string or boolean values, at most 16 fields; every value is listed exactly in the preview. The document's own scripts never run.",
      maxProperties: 16,
      additionalProperties: { type: ["string", "boolean"], maxLength: 300 },
    },
    pages: { type: "string", minLength: 1, title: "Pages", description: "Pages whose fields are flattened." },
    annotations: { type: "boolean", title: "Flatten annotations", description: "For flatten, also flatten annotations into the page content." },
  },
  required: ["op", "file", "outPath"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const REDACT_INPUT = {
  type: "object",
  properties: {
    file: { type: "string", minLength: 1, title: "PDF file", description: "Workspace path to the source PDF." },
    outPath: { type: "string", minLength: 1, title: "Output path", description: "Workspace destination PDF path." },
    text: {
      type: "array",
      title: "Text",
      description: "Every occurrence of this text is removed, case-insensitive and whitespace-flexible.",
      items: { type: "string", minLength: 1 },
      maxItems: 16,
    },
    pattern: {
      type: "array",
      title: "Pattern kinds",
      description: "Checked kinds of text to remove, such as email or card.",
      items: { type: "string", enum: ["email", "phone", "iban", "card", "date", "url"] },
      maxItems: 6,
    },
    regex: {
      type: "array",
      title: "Regular expressions",
      description: "Every match of each regular expression is removed, such as \\d{3}-\\d{2}-\\d{4}.",
      items: { type: "string", minLength: 1 },
      maxItems: 16,
    },
    area: {
      type: "array",
      title: "Areas",
      description: 'Boxes to clear, written PAGE:x,y,w,h in points from the top left with positive width and height, such as "1:72,96,200,20".',
      items: { type: "string", minLength: 1 },
      maxItems: 16,
    },
    id: {
      type: "array",
      title: "Find match ids",
      description: "Redact matches named by find ids for this exact file; repeatable.",
      items: { type: "string", minLength: 1 },
      maxItems: 16,
    },
    fill: { type: "string", minLength: 1, title: "Area fill", description: 'Colour drawn over each area: a colour name, #rrggbb, or "none" (default black).' },
    allowIncomplete: { type: "boolean", title: "Allow incomplete", description: "Write the result even when verification still finds leftover content; default false refuses with redaction_incomplete." },
    removeHidden: { type: "boolean", default: true, title: "Remove hidden copies", description: "Also remove redacted text from bookmarks, properties, XMP, annotations, layers and pieceinfo. Defaults true here; set false to match upstream's default warning behaviour." },
    pages: { type: "string", minLength: 1, title: "Pages", description: "Pages to search for text, patterns and regular expressions." },
  },
  required: ["file", "outPath"],
  additionalProperties: false,
} as const satisfies JsonSchema

const ACTION_RESULT_INNER = {
  type: "object",
  properties: {
    operation: { type: "string", minLength: 1, title: "Operation" },
    outputPath: { type: "string", minLength: 1, title: "Output path" },
    result: { type: "object", additionalProperties: true, title: "Details" },
  },
  required: ["operation", "outputPath"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const ACTION_COMMIT_OUTPUT = {
  type: "object",
  properties: {
    output: ACTION_RESULT_INNER,
    trust: { type: "string", enum: [TRUST] },
  },
  required: ["output", "trust"],
  additionalProperties: false,
} as const satisfies JsonSchema

export function planOutputSchema(methodName: string): JsonSchema {
  return {
    type: "object",
    properties: {
      method: { type: "string", enum: [methodName] },
      output: ACTION_RESULT_INNER,
      changes: { type: "array", maxItems: 20, items: { type: "string", minLength: 1, maxLength: 500 } },
      cost: { type: "string" },
      trust: { type: "string", enum: [TRUST] },
      payload: { type: "object", additionalProperties: true },
    },
    required: ["method", "output", "changes", "cost", "trust"],
    additionalProperties: false,
  }
}
