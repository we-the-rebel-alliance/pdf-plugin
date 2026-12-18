/**
 * Provider boundary for Darkline's headless CLI (`darkline`).
 *
 * Notice `scan` and outbound HTTP form `submit` are intentionally absent from this interface so no plugin method
 * can ever trigger network discovery or outbound HTTP requests.
 */
import type { Workspace } from "../confine.ts"

export type OcrMode = "off" | "auto" | "force"
export type InfoSection = "info" | "outline" | "forms" | "annotations" | "layers" | "attachments" | "fonts"
export type TextFormat = "plain" | "markdown" | "words"
export type SearchMode = "search" | "find" | "grep"
export type FindPattern = "email" | "phone" | "iban" | "card" | "date" | "url"
export type ExportFormat = "markdown" | "text" | "docx" | "xlsx"
export type TransformOp = "split" | "merge" | "pages" | "rotate" | "crop" | "resize" | "compress" | "repair" | "images_to_pdf"
export type AnnotateOp = "annotate" | "stamp" | "number" | "link" | "metadata"
export type FormOp = "fill" | "flatten"

export interface BinaryStatus {
  readonly available: boolean
  readonly binaryPath?: string | undefined
  readonly version?: string | undefined
  readonly ocrModelsAvailable: boolean
  readonly ocrModelsDir?: string | undefined
  readonly problem?: string | undefined
}

export interface InfoRequest {
  readonly file: string
  readonly sections?: readonly InfoSection[] | undefined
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
  readonly ocr?: OcrMode | undefined
}

export interface DiffRequest {
  readonly left: string
  readonly right: string
  readonly textOnly?: boolean | undefined
  readonly pages?: string | undefined
}

export interface RenderRequest {
  readonly file: string
  readonly outDir: string
  readonly pages?: string | undefined
  readonly format?: "png" | "jpeg" | undefined
  readonly dpi?: number | undefined
  readonly scale?: number | undefined
  readonly contactSheet?: boolean | undefined
}

export interface TransformRequest {
  readonly op: TransformOp
  readonly files: readonly string[]
  readonly outPath: string
  readonly pages?: string | undefined
  readonly degrees?: 90 | 180 | 270 | undefined
  readonly box?: string | undefined
  readonly paper?: string | undefined
  readonly splitEvery?: number | undefined
  readonly quality?: "low" | "medium" | "high" | undefined
  readonly checkOnly?: boolean | undefined
}

export interface ExportRequest {
  readonly file: string
  readonly format: ExportFormat
  readonly outPath: string
  readonly pages?: string | undefined
  readonly images?: boolean | undefined
}

export interface AnnotateRequest {
  readonly op: AnnotateOp
  readonly file: string
  readonly outPath: string
  readonly page?: number | undefined
  readonly kind?: string | undefined
  readonly text?: string | undefined
  readonly rect?: readonly number[] | undefined
  readonly color?: string | undefined
  readonly url?: string | undefined
  readonly position?: string | undefined
  readonly title?: string | undefined
  readonly author?: string | undefined
  readonly start?: number | undefined
  readonly prefix?: string | undefined
}

export interface FormRequest {
  readonly op: FormOp
  readonly file: string
  readonly outPath: string
  readonly fields?: Readonly<Record<string, string | boolean>> | undefined
  readonly pages?: string | undefined
}

export interface RedactRequest {
  readonly file: string
  readonly outPath: string
  readonly match?: string | undefined
  readonly pattern?: FindPattern | undefined
  readonly regex?: boolean | undefined
  readonly rect?: readonly number[] | undefined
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
