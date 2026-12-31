/**
 * Provider boundary for Darkline's headless CLI (`darkline`).
 *
 * Every field names a flag or a positional the pinned upstream clap definitions actually take
 * (`anomalyco/darkline@f6120199e37b985e54ac7d2f604cccb632c9f616`, `apps/cli/src/cmd/`), so the provider
 * never invents an option: `render` writes with `-o` and `--sheet`, `text` selects Markdown with
 * `--format markdown`, `export` takes `--to md`, `redact` takes `--text`, `--pattern`, `--regex` and `--area`.
 *
 * Notice `scan` and outbound HTTP form `submit` are intentionally absent from this interface so no plugin method
 * can ever trigger network discovery or outbound HTTP requests.
 */
import type { Workspace } from "../confine.ts"

/** One existing file the preview showed would be overwritten, frozen by size and content hash. */
export interface ReviewedOverwrite {
  /** Workspace-relative destination path. */
  readonly path: string
  /** Byte length of the existing file at preview time. */
  readonly size: number
  /** SHA-256 hex digest of the existing file at preview time. */
  readonly sha256: string
  /** Filesystem device id of the approved inode. */
  readonly dev: number
  /** Filesystem inode number of the approved file. */
  readonly ino: number
  /** Modification time in milliseconds at preview time. */
  readonly mtimeMs: number
  /** Status-change time in milliseconds at preview time. */
  readonly ctimeMs: number
  /** Permission bits of the approved file. */
  readonly mode: number
}

/** One input file frozen at preview time so a commit can refuse input changes before running. */
export interface ReviewedInput {
  /** Workspace-relative input path. */
  readonly path: string
  /** Byte length at preview time. */
  readonly size: number
  /** SHA-256 hex digest at preview time. */
  readonly sha256: string
  readonly dev: number
  readonly ino: number
  readonly mtimeMs: number
  readonly ctimeMs: number
  readonly mode: number
}

/** One exact split output frozen at preview time. */
export interface ReviewedSplitPart {
  readonly name: string
  readonly relative: string
  readonly pages: readonly number[]
}

/** Exact split count, names, pages and digest frozen at preview time. */
export interface ReviewedSplit {
  readonly pageCount: number
  readonly template: string
  readonly folder: string
  readonly basenameTemplate: string
  readonly stem: string
  readonly parts: readonly ReviewedSplitPart[]
  readonly digest: string
}

/** The preview evidence carried into a commit so changed inputs or destinations are refused. */
export interface PlanReview {
  readonly overwrites: readonly ReviewedOverwrite[]
  readonly inputs?: readonly ReviewedInput[] | undefined
  readonly split?: ReviewedSplit | undefined
}

/** `--ocr`: `off`, `auto` or `force`, as `cmd/ocr.rs` defines `OcrMode`. */
export type OcrMode = "off" | "auto" | "force"
/** Each section takes a single PDF. Only the read-only `show` operation is exposed for drawing scales. */
export const INFO_SECTIONS = [
  "info", "outline", "forms", "annotations", "layers", "attachments", "fonts", "standards", "watermarks",
  "hidden", "signatures", "links", "scripts", "images", "models", "blocks", "scale", "takeoff",
] as const
export type InfoSection = (typeof INFO_SECTIONS)[number]
/** `text` writes plain text or Markdown; `words` is its own subcommand, so it is a format here. */
export type TextFormat = "plain" | "markdown" | "words"
/** `search` and `find` read one PDF; `grep` reads many. */
export type SearchMode = "search" | "find" | "grep"
/** The kinds `find --pattern` and `redact --pattern` accept. */
export type FindPattern = "email" | "phone" | "iban" | "card" | "date" | "url"
/** `--detail` of `find`. */
export type FindDetail = "count" | "ids" | "text"
/** `export --to`: the upstream `To` value names. */
export type ExportTo = "md" | "txt" | "docx" | "xlsx"
/** `export --images`: the upstream `ImagesMode` value names. */
export type ImagesMode = "none" | "dir"
/** The transform subcommands this plugin exposes, each a real upstream command. */
export type TransformOp =
  | "split"
  | "merge"
  | "overlay"
  | "replace_pages"
  | "edit_cell"
  | "measure_length"
  | "pages"
  | "rotate"
  | "crop"
  | "resize"
  | "compress"
  | "repair"
  | "images_to_pdf"
  | "nup"
  | "booklet"
  | "margins"
  | "greyscale"
  | "pdfa"
  | "remove_watermarks"
  | "accessibility_repair"
/** The annotation subcommands this plugin exposes, each with its real verb and flags. */
export type AnnotateOp = "annotate" | "stamp" | "number" | "link" | "metadata" | "header_footer"
/** `form fill` and `form flatten`. */
export type FormOp = "fill" | "flatten"
/** `--outline` of `split`, `merge` and `pages`. */
export type OutlineMode = "keep" | "files" | "none"
/** `--order` of `nup`. */
export type NupOrder = "row" | "col" | "rtl"

/**
 * One model's part in OCR, as upstream assigns it (`crates/ocr/src/paddle.rs`).
 *
 * `detection` and `recognition` are the two halves recognition cannot run without, and each has alternatives upstream
 * takes the first available of, so one present model in each group is enough. `optional` marks a model upstream uses
 * when it is installed and carries on without: the Arabic recogniser, the orientation model and the fast pair.
 */
export type OcrModelGroup = "detection" | "recognition" | "optional"

/** One PP-OCR model directory the pin expects, whether it holds `inference.onnx`, and its part in OCR. */
export interface OcrModelStatus {
  readonly id: string
  readonly present: boolean
  readonly group: OcrModelGroup
}

/**
 * What `status` learned about the local OCR models: the path searched, the pinned variant, every model, and two
 * separate verdicts.
 *
 * `ready` is upstream's own test, one detection and one recognition model present, which is what OCR needs to run.
 * `complete` is every model the pin lists, which the optional Arabic, orientation and fast models decide. A machine
 * with the pair and nothing else reads scanned pages, so it is ready and not complete.
 */
export interface OcrStatus {
  readonly modelsDir?: string | undefined
  readonly variant?: string | undefined
  readonly models: readonly OcrModelStatus[]
  readonly ready: boolean
  readonly complete: boolean
}

export interface BinaryStatus {
  readonly available: boolean
  readonly binaryPath?: string | undefined
  readonly version?: string | undefined
  readonly ocr: OcrStatus
  readonly problem?: string | undefined
}

export interface InfoRequest {
  /** An absolute, confined path. */
  readonly file: string
  readonly sections?: readonly InfoSection[] | undefined
  readonly sizes?: boolean | undefined
  readonly colors?: boolean | undefined
  readonly standards?: boolean | undefined
}

export interface TextRequest {
  readonly file: string
  readonly pages?: string | undefined
  readonly format?: TextFormat | undefined
  readonly layout?: boolean | undefined
  readonly ocr?: OcrMode | undefined
  readonly lang?: readonly string[] | undefined
  readonly fast?: boolean | undefined
  readonly dpi?: number | undefined
}

export interface SearchRequest {
  readonly mode: SearchMode
  readonly files: readonly string[]
  readonly query?: string | undefined
  readonly pattern?: FindPattern | undefined
  readonly regex?: boolean | undefined
  readonly pages?: string | undefined
  /** `search` only: `find` and `grep` have no OCR flag upstream. */
  readonly ocr?: OcrMode | undefined
  readonly detail?: FindDetail | undefined
  readonly max?: number | undefined
}

export interface DiffRequest {
  readonly left: string
  readonly right: string
  /** `changes` is reader.diff/2, `visual` is reader.diff/1, `text` is textdiff. `textOnly` remains an alias. */
  readonly mode?: "changes" | "visual" | "text" | undefined
  readonly textOnly?: boolean | undefined
  readonly pages?: string | undefined
  readonly pagesB?: string | undefined
  readonly dpi?: number | undefined
  readonly threshold?: number | undefined
  readonly minPixels?: number | undefined
  readonly ignoreCase?: boolean | undefined
  readonly ignorePunctuation?: boolean | undefined
  readonly noGraphics?: boolean | undefined
  readonly noForms?: boolean | undefined
  readonly annotations?: boolean | undefined
  readonly anchors?: boolean | undefined
  readonly context?: number | undefined
  readonly exact?: boolean | undefined
}

export interface RenderRequest {
  readonly file: string
  readonly review?: PlanReview | undefined
  /** `-o`: the output template, with `{page}` and `{stem}` as upstream fills them. */
  readonly output: string
  /** `--sheet`: one contact sheet image at this path. */
  readonly sheet?: string | undefined
  readonly pages?: string | undefined
  readonly format?: "png" | "jpeg" | "jpg" | "webp" | undefined
  readonly dpi?: number | undefined
  readonly scale?: number | undefined
  readonly width?: number | undefined
  readonly height?: number | undefined
  readonly thumbnail?: number | undefined
  readonly region?: string | undefined
  readonly quality?: number | undefined
  readonly darkPages?: boolean | undefined
  readonly background?: string | undefined
  readonly columns?: number | undefined
  readonly noAnnotations?: boolean | undefined
}

export interface TransformRequest {
  readonly op: TransformOp
  readonly review?: PlanReview | undefined
  readonly files: readonly string[]
  /** The output path, or the `{n}` template `split` writes. Absent only for `repair` or `pdfa` with `checkOnly`. */
  readonly outPath?: string | undefined
  readonly cell?: { readonly page: number; readonly table: number; readonly row: number; readonly column: number; readonly text: string }
  readonly length?: { readonly page: number; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly unit: string }
  readonly pages?: string | undefined
  readonly degrees?: number | undefined
  readonly absolute?: boolean | undefined
  readonly box?: string | undefined
  readonly size?: string | undefined
  readonly center?: boolean | undefined
  readonly quality?: number | undefined
  readonly images?: boolean | undefined
  readonly maxDpi?: number | undefined
  readonly linearize?: boolean | undefined
  readonly checkOnly?: boolean | undefined
  readonly every?: number | undefined
  readonly ranges?: string | undefined
  readonly at?: string | undefined
  readonly deletePages?: string | undefined
  readonly reverse?: boolean | undefined
  readonly pageSize?: string | undefined
  readonly margin?: number | undefined
  readonly landscape?: boolean | undefined
  readonly outline?: OutlineMode | undefined
  readonly perSheet?: number | undefined
  readonly sheet?: string | undefined
  readonly order?: NupOrder | undefined
  readonly gutter?: number | undefined
  readonly noAutoRotate?: boolean | undefined
  readonly rtl?: boolean | undefined
  readonly top?: number | undefined
  readonly right?: number | undefined
  readonly bottom?: number | undefined
  readonly left?: number | undefined
  readonly all?: number | undefined
  readonly centre?: boolean | undefined
  readonly noMarkup?: boolean | undefined
  readonly remove?: string | undefined
  readonly title?: string | undefined
  readonly lang?: string | undefined
  readonly alts?: readonly string[] | undefined
  readonly decoratives?: readonly string[] | undefined
  readonly noAuto?: boolean | undefined
}

export interface ExportRequest {
  readonly file: string
  readonly review?: PlanReview | undefined
  readonly to: ExportTo
  readonly outPath: string
  readonly pages?: string | undefined
  readonly images?: ImagesMode | undefined
  readonly imagesDir?: string | undefined
  readonly pageMarkers?: boolean | undefined
  readonly frontMatter?: boolean | undefined
  readonly textMode?: "paragraphs" | "lines" | "layout" | undefined
  readonly pageBreaks?: "none" | "ff" | undefined
  readonly keepFurniture?: boolean | undefined
  readonly tables?: "auto" | "lattice" | "stream" | "none" | undefined
  readonly sheets?: "table" | "page" | "document" | undefined
  readonly ocr?: OcrMode | undefined
  readonly lang?: readonly string[] | undefined
  readonly fast?: boolean | undefined
  readonly dpi?: number | undefined
}

export interface AnnotateRequest {
  readonly op: AnnotateOp
  readonly review?: PlanReview | undefined
  readonly file: string
  readonly outPath: string
  readonly page?: number | undefined
  readonly type?: string | undefined
  readonly box?: string | undefined
  readonly text?: string | undefined
  readonly color?: string | undefined
  readonly fill?: string | undefined
  readonly opacity?: number | undefined
  readonly size?: number | undefined
  readonly rotate?: number | undefined
  readonly diagonal?: boolean | undefined
  readonly under?: boolean | undefined
  readonly position?: string | undefined
  readonly pages?: string | undefined
  readonly uri?: string | undefined
  readonly gotoPage?: number | undefined
  readonly dest?: string | undefined
  readonly start?: number | undefined
  readonly bates?: string | undefined
  readonly digits?: number | undefined
  readonly numberFormat?: string | undefined
  readonly title?: string | undefined
  readonly author?: string | undefined
  readonly subject?: string | undefined
  readonly keywords?: string | undefined
  readonly topLeft?: string | undefined
  readonly topCenter?: string | undefined
  readonly topRight?: string | undefined
  readonly bottomLeft?: string | undefined
  readonly bottomCenter?: string | undefined
  readonly bottomRight?: string | undefined
  readonly date?: string | undefined
  readonly margin?: number | undefined
  readonly skipFirst?: boolean | undefined
}

export interface FormRequest {
  readonly op: FormOp
  readonly review?: PlanReview | undefined
  readonly file: string
  readonly outPath: string
  readonly fields?: Readonly<Record<string, string | boolean>> | undefined
  readonly pages?: string | undefined
  readonly annotations?: boolean | undefined
}

export interface RedactRequest {
  readonly file: string
  readonly review?: PlanReview | undefined
  readonly outPath: string
  /** `--text`: every occurrence of this text; repeatable. */
  readonly text?: readonly string[] | undefined
  /** `--pattern`: a checked kind of text; repeatable. */
  readonly pattern?: readonly FindPattern[] | undefined
  /** `--regex`: a regular expression; repeatable. */
  readonly regex?: readonly string[] | undefined
  /** `--area`: `PAGE:x,y,w,h`; repeatable. */
  readonly area?: readonly string[] | undefined
  /** `--id`: a match id from `find`; repeatable. */
  readonly id?: readonly string[] | undefined
  /** `--fill`: colour drawn over each redaction area, or `none`; upstream defaults to black. */
  readonly fill?: string | undefined
  /** `--allow-incomplete`: write even when verification still finds leftover content. */
  readonly allowIncomplete?: boolean | undefined
  /** `--remove-hidden`: also remove redacted text from bookmarks, properties, XMP, annotations, layers and pieceinfo. Defaults to true here. */
  readonly removeHidden?: boolean | undefined
  readonly pages?: string | undefined
}

export interface PdfProvider {
  status(signal?: AbortSignal): Promise<BinaryStatus>
  info(workspace: Workspace, req: InfoRequest, signal?: AbortSignal): Promise<Record<string, unknown>>
  text(workspace: Workspace, req: TextRequest, signal?: AbortSignal): Promise<Record<string, unknown>>
  search(workspace: Workspace, req: SearchRequest, signal?: AbortSignal): Promise<Record<string, unknown>>
  diff(workspace: Workspace, req: DiffRequest, signal?: AbortSignal): Promise<Record<string, unknown>>
  render(workspace: Workspace, req: RenderRequest, signal?: AbortSignal): Promise<Record<string, unknown>>
  transform(workspace: Workspace, req: TransformRequest, signal?: AbortSignal): Promise<Record<string, unknown>>
  exportPdf(workspace: Workspace, req: ExportRequest, signal?: AbortSignal): Promise<Record<string, unknown>>
  annotate(workspace: Workspace, req: AnnotateRequest, signal?: AbortSignal): Promise<Record<string, unknown>>
  form(workspace: Workspace, req: FormRequest, signal?: AbortSignal): Promise<Record<string, unknown>>
  redact(workspace: Workspace, req: RedactRequest, signal?: AbortSignal): Promise<Record<string, unknown>>
}
