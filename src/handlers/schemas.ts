/**
 * Shared JSON Schemas for `pdf-plugin` methods and actions. Every action input property carries a `title` and clear
 * description so a host can render a human confirmation prompt directly from the schema.
 */
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"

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
      description: "Optional inspection sections to read alongside info.",
      items: {
        type: "string",
        enum: ["info", "outline", "forms", "annotations", "layers", "attachments", "fonts"],
      },
      minItems: 1,
      maxItems: 7,
    },
  },
  required: ["file"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const PDF_TEXT_INPUT = {
  type: "object",
  properties: {
    file: { type: "string", minLength: 1, title: "PDF file", description: "Workspace path to the PDF file." },
    pages: { type: "string", minLength: 1, title: "Pages", description: 'Optional 1-based page range such as "1-3,5".' },
    format: { type: "string", enum: ["plain", "markdown", "words"], title: "Format", description: "Extracted text layout format." },
    layout: { type: "boolean", title: "Preserve layout", description: "Keep multi-column layout spacing when reading plain text." },
    ocr: { type: "string", enum: ["off", "auto", "force"], title: "OCR mode", description: "When to run local OCR on scanned pages or images." },
    lang: {
      type: "array",
      title: "OCR languages",
      description: "Optional BCP-47 language hints for OCR, such as en or ja.",
      items: { type: "string", minLength: 1 },
      maxItems: 8,
    },
    fast: { type: "boolean", title: "Fast OCR", description: "Use faster, lower-resolution OCR models." },
    dpi: { type: "number", minimum: 72, maximum: 600, title: "OCR DPI", description: "Render DPI used during OCR." },
  },
  required: ["file"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const PDF_SEARCH_INPUT = {
  type: "object",
  properties: {
    mode: { type: "string", enum: ["search", "find", "grep"], title: "Search mode", description: "search (one PDF), find (structured patterns), or grep (many PDFs)." },
    files: {
      type: "array",
      title: "PDF files",
      description: "One or more workspace PDF paths.",
      items: { type: "string", minLength: 1 },
      minItems: 1,
      maxItems: 100,
    },
    query: { type: "string", minLength: 1, title: "Query", description: "Literal text or regular expression to match." },
    pattern: { type: "string", enum: ["email", "phone", "iban", "card", "date", "url"], title: "Pattern kind", description: "Structured data pattern for find mode." },
    regex: { type: "boolean", title: "Regular expression", description: "Treat query as a regular expression." },
    pages: { type: "string", minLength: 1, title: "Pages", description: 'Optional 1-based page range such as "1-5".' },
    ocr: { type: "string", enum: ["off", "auto", "force"], title: "OCR mode", description: "Run local OCR before searching scanned pages." },
  },
  required: ["mode", "files"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const PDF_DIFF_INPUT = {
  type: "object",
  properties: {
    left: { type: "string", minLength: 1, title: "Left PDF", description: "Workspace path to the first PDF." },
    right: { type: "string", minLength: 1, title: "Right PDF", description: "Workspace path to the second PDF." },
    textOnly: { type: "boolean", title: "Text diff only", description: "Compare text page by page without visual pixel diff." },
    pages: { type: "string", minLength: 1, title: "Pages", description: "Optional 1-based page range." },
  },
  required: ["left", "right"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const RENDER_INPUT = {
  type: "object",
  properties: {
    file: { type: "string", minLength: 1, title: "PDF file", description: "Workspace path to the PDF file." },
    outDir: { type: "string", minLength: 1, title: "Output folder", description: "Workspace folder where rendered images are written (default outputs/pdf)." },
    pages: { type: "string", minLength: 1, title: "Pages", description: 'Optional 1-based page range such as "1-3".' },
    format: { type: "string", enum: ["png", "jpeg"], title: "Image format", description: "Output image format (png or jpeg)." },
    dpi: { type: "number", minimum: 36, maximum: 600, title: "DPI", description: "Render resolution in DPI." },
    scale: { type: "number", minimum: 0.1, maximum: 8, title: "Scale", description: "Scale factor relative to 72 DPI." },
    contactSheet: { type: "boolean", title: "Contact sheet", description: "Render a thumbnail contact sheet instead of one image per page." },
  },
  required: ["file"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const TRANSFORM_INPUT = {
  type: "object",
  properties: {
    op: {
      type: "string",
      enum: ["split", "merge", "pages", "rotate", "crop", "resize", "compress", "repair", "images_to_pdf"],
      title: "Transform operation",
      description: "Which PDF transformation to apply.",
    },
    files: {
      type: "array",
      title: "Input files",
      description: "One or more workspace input files (PDFs, or images for images_to_pdf).",
      items: { type: "string", minLength: 1 },
      minItems: 1,
      maxItems: 100,
    },
    outPath: { type: "string", minLength: 1, title: "Output path", description: "Workspace destination path (or folder for split)." },
    pages: { type: "string", minLength: 1, title: "Pages", description: "1-based page range or selection." },
    degrees: { type: "integer", enum: [90, 180, 270], title: "Rotation degrees", description: "Clockwise rotation angle for rotate." },
    box: { type: "string", minLength: 1, title: "Crop box", description: "Crop box or margins specification." },
    paper: { type: "string", minLength: 1, title: "Paper size", description: 'Target paper size for resize, such as "a4" or "letter".' },
    splitEvery: { type: "integer", minimum: 1, title: "Pages per split", description: "Split every N pages." },
    quality: { type: "string", enum: ["low", "medium", "high"], title: "Compression quality", description: "Image recompression quality for compress." },
    checkOnly: { type: "boolean", title: "Check only", description: "For repair, inspect damage without writing." },
  },
  required: ["op", "files", "outPath"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const EXPORT_INPUT = {
  type: "object",
  properties: {
    file: { type: "string", minLength: 1, title: "PDF file", description: "Workspace path to the source PDF." },
    format: { type: "string", enum: ["markdown", "text", "docx", "xlsx"], title: "Export format", description: "Target format to export." },
    outPath: { type: "string", minLength: 1, title: "Output path", description: "Workspace destination file path." },
    pages: { type: "string", minLength: 1, title: "Pages", description: "Optional 1-based page range." },
    images: { type: "boolean", title: "Extract images", description: "Save embedded figures beside Markdown output." },
  },
  required: ["file", "format", "outPath"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const ANNOTATE_INPUT = {
  type: "object",
  properties: {
    op: { type: "string", enum: ["annotate", "stamp", "number", "link", "metadata"], title: "Operation", description: "Annotation or metadata operation." },
    file: { type: "string", minLength: 1, title: "PDF file", description: "Workspace path to the source PDF." },
    outPath: { type: "string", minLength: 1, title: "Output path", description: "Workspace destination PDF path." },
    page: { type: "integer", minimum: 1, title: "Page", description: "1-based page number." },
    kind: { type: "string", minLength: 1, title: "Annotation kind", description: "Markup kind such as highlight, underline, strike, note, or rectangle." },
    text: { type: "string", minLength: 1, title: "Text", description: "Annotation note, stamp text, or link label." },
    rect: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4, title: "Rectangle", description: "Bounding box [x0, y0, x1, y1] in PDF points." },
    color: { type: "string", minLength: 1, title: "Colour", description: "Colour name or #rrggbb hex string." },
    url: { type: "string", minLength: 1, title: "Link URL", description: "Target URI for link operations." },
    position: { type: "string", minLength: 1, title: "Position", description: "Stamp or numbering placement." },
    title: { type: "string", title: "Title", description: "Document title for metadata." },
    author: { type: "string", title: "Author", description: "Document author for metadata." },
    start: { type: "integer", minimum: 1, title: "Start number", description: "Starting number for page or Bates numbering." },
    prefix: { type: "string", title: "Prefix", description: "Optional prefix for Bates numbering." },
  },
  required: ["op", "file", "outPath"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const FORM_INPUT = {
  type: "object",
  properties: {
    op: { type: "string", enum: ["fill", "flatten"], title: "Form operation", description: "Fill field values or flatten form widgets." },
    file: { type: "string", minLength: 1, title: "PDF file", description: "Workspace path to the source PDF." },
    outPath: { type: "string", minLength: 1, title: "Output path", description: "Workspace destination PDF path." },
    fields: {
      type: "object",
      title: "Field values",
      description: "Map of form field names to string or boolean values when filling.",
      additionalProperties: { type: ["string", "boolean"] },
    },
    pages: { type: "string", minLength: 1, title: "Pages", description: "Optional 1-based page range." },
  },
  required: ["op", "file", "outPath"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const REDACT_INPUT = {
  type: "object",
  properties: {
    file: { type: "string", minLength: 1, title: "PDF file", description: "Workspace path to the source PDF." },
    outPath: { type: "string", minLength: 1, title: "Output path", description: "Workspace destination PDF path." },
    match: { type: "string", minLength: 1, title: "Match text", description: "Literal text or regular expression to redact permanently." },
    pattern: { type: "string", enum: ["email", "phone", "iban", "card", "date", "url"], title: "Pattern kind", description: "Structured data pattern to redact permanently." },
    regex: { type: "boolean", title: "Regular expression", description: "Treat match as a regular expression." },
    rect: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4, title: "Rectangle", description: "Bounding box [x0, y0, x1, y1] in PDF points to redact." },
    pages: { type: "string", minLength: 1, title: "Pages", description: "Optional 1-based page range." },
  },
  required: ["file", "outPath"],
  additionalProperties: false,
} as const satisfies JsonSchema

export const ACTION_RESULT_INNER = {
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
