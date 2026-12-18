/**
 * Darkline CLI provider implementation: translates typed `PdfProvider` requests into confined, validated `darkline`
 * invocations without ever invoking `scan` or outbound network tools.
 */
import { dirname } from "node:path"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { confinePath, ensureConfinedDir, type Workspace } from "../confine.ts"
import type { DarklineRunner } from "./runner.ts"
import type {
  AnnotateRequest,
  BinaryStatus,
  DiffRequest,
  ExportRequest,
  FormRequest,
  InfoRequest,
  InfoSection,
  PdfProvider,
  RedactRequest,
  RenderRequest,
  SearchRequest,
  TextRequest,
  TransformRequest,
} from "./types.ts"

const VALID_PAGE_RANGE = /^[0-9,\-\s]+$/

function pageFlags(pages: string | undefined): string[] {
  if (pages === undefined) return []
  const trimmed = pages.trim()
  if (trimmed === "") return []
  if (!VALID_PAGE_RANGE.test(trimmed)) {
    throw new SourceError({
      code: "INPUT_INVALID",
      what: `Invalid page range "${pages}"`,
      next: 'Use 1-based page numbers or ranges such as "1-3,5".',
    })
  }
  return [`--pages=${trimmed}`]
}

function parentDirOf(filePath: string): string {
  const dir = dirname(filePath)
  return dir === "" ? "." : dir
}

export function createDarklineProvider(runner: DarklineRunner): PdfProvider {
  return {
    status(signal?: AbortSignal): Promise<BinaryStatus> {
      return runner.checkStatus(signal)
    },

    async info(workspace: Workspace, req: InfoRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const file = confinePath(workspace, req.file, "read")
      const sections: readonly InfoSection[] = req.sections && req.sections.length > 0 ? req.sections : ["info"]
      const out: Record<string, unknown> = { file: file.relative }
      for (const section of sections) {
        out[section] = await runner.runJson({
          subcommand: section,
          positionals: [file.relative],
          cwd: workspace.directory,
          signal,
        })
      }
      return out
    },

    async text(workspace: Workspace, req: TextRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const file = confinePath(workspace, req.file, "read")
      const ocr = req.ocr ?? "off"
      if (ocr === "force") {
        const flags = [...pageFlags(req.pages), "--force"]
        if (req.lang && req.lang.length > 0) flags.push(`--lang=${req.lang.join(",")}`)
        if (req.fast === true) flags.push("--fast")
        if (req.dpi !== undefined) flags.push(`--dpi=${req.dpi}`)
        return runner.runJson({ subcommand: "ocr", flags, positionals: [file.relative], cwd: workspace.directory, signal })
      }
      const subcommand = req.format === "words" ? "words" : "text"
      const flags = [...pageFlags(req.pages)]
      if (subcommand === "text") {
        if (req.format === "markdown") flags.push("--markdown")
        if (req.layout === true) flags.push("--layout")
        if (ocr === "auto") flags.push("--ocr=auto")
        if (req.lang && req.lang.length > 0) flags.push(`--lang=${req.lang.join(",")}`)
        if (req.fast === true) flags.push("--fast")
        if (req.dpi !== undefined) flags.push(`--dpi=${req.dpi}`)
      }
      return runner.runJson({ subcommand, flags, positionals: [file.relative], cwd: workspace.directory, signal })
    },

    async search(workspace: Workspace, req: SearchRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      if (req.files.length === 0) {
        throw new SourceError({ code: "INPUT_INVALID", what: "At least one PDF file is required", next: "Pass one or more workspace PDF paths." })
      }
      const confinedFiles = req.files.map((item) => confinePath(workspace, item, "read").relative)
      const flags = [...pageFlags(req.pages)]
      if (req.regex === true) flags.push("--regex")
      if (req.ocr === "auto" || req.ocr === "force") flags.push(`--ocr=${req.ocr}`)

      if (req.mode === "find") {
        if (req.pattern !== undefined) flags.push(`--kind=${req.pattern}`)
        const positionals = req.query !== undefined ? [req.query, ...confinedFiles] : confinedFiles
        return runner.runJson({ subcommand: "find", flags, positionals, cwd: workspace.directory, signal })
      }
      if (req.query === undefined || req.query === "") {
        throw new SourceError({ code: "INPUT_INVALID", what: "Search query is required for search and grep", next: "Provide a non-empty query string." })
      }
      if (req.mode === "grep") {
        return runner.runJson({ subcommand: "grep", flags, positionals: [req.query, ...confinedFiles], cwd: workspace.directory, signal })
      }
      const firstFile = confinedFiles[0]
      if (firstFile === undefined) {
        throw new SourceError({ code: "INPUT_INVALID", what: "At least one file is required", next: "Pass a workspace PDF path." })
      }
      return runner.runJson({ subcommand: "search", flags, positionals: [req.query, firstFile], cwd: workspace.directory, signal })
    },

    async diff(workspace: Workspace, req: DiffRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const left = confinePath(workspace, req.left, "read")
      const right = confinePath(workspace, req.right, "read")
      const flags = [...pageFlags(req.pages)]
      const subcommand = req.textOnly === true ? "textdiff" : "diff"
      return runner.runJson({ subcommand, flags, positionals: [left.relative, right.relative], cwd: workspace.directory, signal })
    },

    async render(workspace: Workspace, req: RenderRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const file = confinePath(workspace, req.file, "read")
      const outDir = ensureConfinedDir(workspace, req.outDir)
      const flags = [...pageFlags(req.pages), `--out-dir=${outDir.relative}`]
      if (req.format !== undefined) flags.push(`--format=${req.format}`)
      if (req.dpi !== undefined) flags.push(`--dpi=${req.dpi}`)
      if (req.scale !== undefined) flags.push(`--scale=${req.scale}`)
      if (req.contactSheet === true) flags.push("--contact-sheet")
      return runner.runJson({ subcommand: "render", flags, positionals: [file.relative], cwd: workspace.directory, signal })
    },

    async transform(workspace: Workspace, req: TransformRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      if (req.files.length === 0) {
        throw new SourceError({ code: "INPUT_INVALID", what: "At least one input file is required", next: "Pass one or more workspace files." })
      }
      const files = req.files.map((item) => confinePath(workspace, item, "read").relative)
      const out = confinePath(workspace, req.outPath, "write")
      if (req.op === "split") ensureConfinedDir(workspace, req.outPath)
      else ensureConfinedDir(workspace, parentDirOf(req.outPath))

      const flags: string[] = [`-o=${out.relative}`]
      if (req.pages !== undefined) flags.push(...pageFlags(req.pages))
      if (req.degrees !== undefined) flags.push(`--degrees=${req.degrees}`)
      if (req.box !== undefined) flags.push(`--box=${req.box}`)
      if (req.paper !== undefined) flags.push(`--paper=${req.paper}`)
      if (req.splitEvery !== undefined) flags.push(`--every=${req.splitEvery}`)
      if (req.quality !== undefined) flags.push(`--quality=${req.quality}`)
      if (req.checkOnly === true) flags.push("--check")

      const subcommand = req.op === "images_to_pdf" ? "images-to-pdf" : req.op
      return runner.runJson({ subcommand, flags, positionals: files, cwd: workspace.directory, signal })
    },

    async exportPdf(workspace: Workspace, req: ExportRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const file = confinePath(workspace, req.file, "read")
      const out = confinePath(workspace, req.outPath, "write")
      ensureConfinedDir(workspace, parentDirOf(req.outPath))
      const flags = [...pageFlags(req.pages), `--format=${req.format}`, `-o=${out.relative}`]
      if (req.images === true) flags.push("--images")
      return runner.runJson({ subcommand: "export", flags, positionals: [file.relative], cwd: workspace.directory, signal })
    },

    async annotate(workspace: Workspace, req: AnnotateRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const file = confinePath(workspace, req.file, "read")
      const out = confinePath(workspace, req.outPath, "write")
      ensureConfinedDir(workspace, parentDirOf(req.outPath))
      const flags: string[] = [`-o=${out.relative}`]
      if (req.page !== undefined) flags.push(`--page=${req.page}`)
      if (req.kind !== undefined) flags.push(`--kind=${req.kind}`)
      if (req.text !== undefined) flags.push(`--text=${req.text}`)
      if (req.rect !== undefined) flags.push(`--rect=${req.rect.join(",")}`)
      if (req.color !== undefined) flags.push(`--color=${req.color}`)
      if (req.url !== undefined) flags.push(`--url=${req.url}`)
      if (req.position !== undefined) flags.push(`--position=${req.position}`)
      if (req.title !== undefined) flags.push(`--title=${req.title}`)
      if (req.author !== undefined) flags.push(`--author=${req.author}`)
      if (req.start !== undefined) flags.push(`--start=${req.start}`)
      if (req.prefix !== undefined) flags.push(`--prefix=${req.prefix}`)
      return runner.runJson({ subcommand: req.op, flags, positionals: [file.relative], cwd: workspace.directory, signal })
    },

    async form(workspace: Workspace, req: FormRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const file = confinePath(workspace, req.file, "read")
      const out = confinePath(workspace, req.outPath, "write")
      ensureConfinedDir(workspace, parentDirOf(req.outPath))
      const flags: string[] = [`-o=${out.relative}`, ...pageFlags(req.pages)]
      if (req.op === "flatten") {
        flags.push("--flatten")
      } else if (req.fields !== undefined) {
        for (const [k, v] of Object.entries(req.fields)) {
          flags.push(`--set=${k}=${String(v)}`)
        }
      }
      return runner.runJson({ subcommand: "form", flags, positionals: [file.relative], cwd: workspace.directory, signal })
    },

    async redact(workspace: Workspace, req: RedactRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const file = confinePath(workspace, req.file, "read")
      const out = confinePath(workspace, req.outPath, "write")
      ensureConfinedDir(workspace, parentDirOf(req.outPath))
      const flags: string[] = [`-o=${out.relative}`, ...pageFlags(req.pages)]
      if (req.match !== undefined) flags.push(`--match=${req.match}`)
      if (req.pattern !== undefined) flags.push(`--kind=${req.pattern}`)
      if (req.regex === true) flags.push("--regex")
      if (req.rect !== undefined) flags.push(`--rect=${req.rect.join(",")}`)
      return runner.runJson({ subcommand: "redact", flags, positionals: [file.relative], cwd: workspace.directory, signal })
    },
  }
}
