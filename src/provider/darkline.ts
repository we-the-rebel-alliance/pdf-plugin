/**
 * Darkline CLI provider: translates typed `PdfProvider` requests into confined, validated `darkline` invocations.
 *
 * The positional order and every flag are the pinned upstream clap definitions' own
 * (`anomalyco/darkline@f6120199e37b985e54ac7d2f604cccb632c9f616`, `apps/cli/src/cmd/`):
 *
 * - `search FILE QUERY` (`cmd/search.rs`) and `find FILE [QUERY]` (`cmd/find.rs`) take the PDF first and the query
 *   second. The confined file path is always the first positional, so a query can never be read as a file.
 * - `grep PATTERN FILE...` (`cmd/search.rs`) is regex by default; `-F` selects literal text.
 * - `render FILE -o TEMPLATE [--sheet PATH]` (`cmd/render.rs`), `text FILE --format markdown` (`cmd/text.rs`),
 *   `export FILE --to md|txt|docx|xlsx [--images none|dir]` (`cmd/export.rs`).
 * - `form fill` and `form flatten` (`cmd/form.rs`); `fill` always carries `--no-scripts`, so a document's own
 *   JavaScript is never executed.
 * - `redact FILE [--text TEXT] [--pattern KIND] [--regex REGEX] [--area PAGE:x,y,w,h]` (`cmd/redact.rs`).
 * - `annotate add`, `link add` and `metadata set` (`cmd/annotate.rs`, `cmd/edit.rs`).
 * - `split`, `merge`, `pages`, `rotate`, `crop`, `resize --size`, `compress --quality 1-100 --images`,
 *   `repair --check`, `images-to-pdf` (`cmd/edit.rs`, `cmd/repair.rs`).
 *
 * `scan` and outbound HTTP form `submit` are absent from this interface, so no plugin method can ever trigger
 * network discovery or an outbound request.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { join, posix } from "node:path"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { confinePath, type Workspace } from "../confine.ts"
import {
  pageFlags,
  planInvalid,
  resolveAnnotateRequest,
  resolveExportRequest,
  resolveFormRequest,
  resolveRedactRequest,
  resolveRenderRequest,
  resolveTransformRequest,
  snapshotFile,
  snapshotsMatch,
  verifyReviewedInputs,
  verifySplitReview,
  type PlannedOutput,
} from "../validation.ts"
import type { DarklineRunner } from "./runner.ts"
import { beginCommitStage, type CommitStage, type FinalMapping } from "./staging.ts"
import { INFO_SECTIONS } from "./types.ts"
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

const MAX_QUERY = 4_096

function invalid(what: string, next: string): SourceError {
  return new SourceError({ code: "INPUT_INVALID", what, next })
}

function unavailable(what: string, next: string): SourceError {
  return new SourceError({ code: "UNAVAILABLE", what, next })
}

/**
 * A text query, checked so it can never be mistaken for a flag or standard input.
 *
 * Only `-` and a leading `-` are refused, because those are what the CLI's own argument parser would take as one of
 * its options. A path-looking query is passed on unchanged: `search FILE QUERY` and `find FILE [QUERY]` put the
 * confined file first, so the CLI reads such a query as the text to find, never as a file to open.
 */
function queryValue(query: string | undefined, what: string): string {
  if (typeof query !== "string") {
    throw invalid(`No ${what} was given`, `Pass the ${what} to match.`)
  }
  const trimmed = query.trim()
  if (trimmed === "") {
    throw invalid(`The ${what} is empty`, `Pass a non-empty ${what}.`)
  }
  if (trimmed === "-") {
    throw invalid(`"-" is standard input, not a ${what}`, `Pass the words to find as a ${what}.`)
  }
  if (trimmed.startsWith("-")) {
    throw invalid(`"${trimmed}" looks like an option, not ${what}`, `Pass the words to find; an option cannot be a ${what}.`)
  }
  if (trimmed.includes("\0") || trimmed.length > MAX_QUERY) {
    throw invalid(`The ${what} is not usable text`, `Pass ${what} shorter than ${MAX_QUERY} characters.`)
  }
  return trimmed
}

/** Confine an absolute or relative path once, and pass the absolute path to the CLI. */
function readPath(workspace: Workspace, path: string): string {
  return confinePath(workspace, path, "read").absolute
}

function extensionOf(relativePath: string): string {
  const name = posix.basename(relativePath)
  const dot = name.lastIndexOf(".")
  return dot > 0 ? name.slice(dot) : ""
}

function finalRelative(folder: string, name: string): string {
  return folder === "." || folder === "" ? name : `${folder}/${name}`
}

function singleStagedOutput(stage: CommitStage, output: PlannedOutput): { readonly staged: string; readonly dir: string; readonly expectedName: string } {
  return {
    staged: join(stage.subdir("out"), `output${extensionOf(output.relative)}`),
    dir: stage.subdir("out"),
    expectedName: `output${extensionOf(output.relative)}`,
  }
}

function pageFlagsFor(flag: string, pages: string | undefined): string[] {
  return pageFlags(pages).map((value) => `${flag}${value.slice("--pages".length)}`)
}

function finalAbsolute(workspace: Workspace, relative: string): string {
  return confinePath(workspace, relative, "write").absolute
}

function rewriteResultPaths(
  value: unknown,
  replacements: ReadonlyMap<string, string>,
  stageRoot?: string,
  workspace?: Workspace,
): unknown {
  if (typeof value === "string") {
    const exact = replacements.get(value)
    if (exact !== undefined) return exact
    if (stageRoot !== undefined && workspace !== undefined && value.includes(stageRoot)) {
      return value.split(stageRoot).join(workspace.directory)
    }
    return value
  }
  if (Array.isArray(value)) return value.map((item) => rewriteResultPaths(item, replacements, stageRoot, workspace))
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = rewriteResultPaths(entry, replacements, stageRoot, workspace)
    }
    return out
  }
  return value
}

function resultWithFinalPaths(
  workspace: Workspace,
  stage: CommitStage,
  result: Record<string, unknown>,
  mappings: readonly FinalMapping[],
): Record<string, unknown> {
  const replacements = new Map<string, string>()
  for (const mapping of mappings) {
    replacements.set(mapping.staged, finalAbsolute(workspace, mapping.finalRelative))
  }
  const rewritten = rewriteResultPaths(result, replacements, stage.directory.absolute, workspace) as Record<string, unknown>
  const serialized = JSON.stringify(rewritten)
  if (serialized.includes(stage.directory.relative)) {
    return JSON.parse(serialized.split(stage.directory.relative).join("<workspace>")) as Record<string, unknown>
  }
  return rewritten
}

function markdownHref(outputRelative: string, figuresRelative: string): string {
  const from = posix.dirname(outputRelative)
  const rel = posix.relative(from === "." ? "" : from, figuresRelative)
  return rel === "" ? "." : rel
}

function encodeMarkdownPath(path: string): string {
  return path.split("/").map((part) => encodeURIComponent(part).replaceAll("(", "%28").replaceAll(")", "%29")).join("/")
}

/** Darkline 1.9.14 reports paths relative to its staged Markdown file, including in the JSON images list. */
function rewriteMarkdownFigures(
  stagedOut: string,
  stagedFigures: string,
  href: string,
  figureNames: ReadonlySet<string>,
  result: Record<string, unknown>,
): void {
  const relative = markdownHref(stagedOut, stagedFigures)
  const prefixes = [relative, stagedFigures, encodeMarkdownPath(stagedFigures), stagedFigures.replaceAll(" ", "%20")].map((dir) => `${dir}/`)
  const next = "Check the darkline binary and preview the export again."
  const linked = new Set<string>()
  const markdown = readFileSync(stagedOut, "utf8")
  // Match image destinations only. A relative path can also occur in ordinary PDF text.
  const rewritten = markdown.replace(/(!\[(?:\\.|[^\]\\\r\n])*\]\()([^)\r\n]+)\)/gu, (original, opening: string, target: string) => {
    const prefix = prefixes.find((candidate) => target.startsWith(candidate))
    if (prefix === undefined) return original
    const name = target.slice(prefix.length).replaceAll("%20", " ")
    if (!figureNames.has(name)) throw unavailable(`The exported Markdown links to a missing figure "${name}"`, next)
    linked.add(name)
    return `${opening}${encodeMarkdownPath(`${href}/${name}`)})`
  })
  if (rewritten.includes(posix.dirname(stagedFigures))) {
    throw unavailable("The exported Markdown still links to a private staging path", next)
  }
  if (Array.isArray(result.images)) {
    // resultWithFinalPaths maps these exact staged files to their installed absolute paths.
    result.images = result.images.map((image: unknown) => {
      const name = typeof image === "string" ? posix.basename(image) : ""
      if (!linked.has(name) || (image !== `${relative}/${name}` && image !== join(stagedFigures, name))) {
        throw unavailable("The Markdown export reports a missing figure or an unexpected image path", next)
      }
      return join(stagedFigures, name)
    })
  }
  if (rewritten !== markdown) {
    writeFileSync(stagedOut, rewritten)
    // Rust counts Unicode code points, so subtract the extra UTF-16 unit for each supplementary character.
    if (typeof result.chars === "number") result.chars = rewritten.length - (rewritten.match(/[\u{10000}-\u{10ffff}]/gu)?.length ?? 0)
  }
}

export function createDarklineProvider(runner: DarklineRunner): PdfProvider {
  return {
    status(signal?: AbortSignal): Promise<BinaryStatus> {
      return runner.checkStatus(signal)
    },

    async info(workspace: Workspace, req: InfoRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const file = readPath(workspace, req.file)
      const sections: readonly InfoSection[] = req.sections && req.sections.length > 0 ? req.sections : ["info"]
      if ((req.sizes === true || req.colors === true || req.standards === true) && !sections.includes("info")) {
        throw invalid("sizes, colors and standards belong to the info section", 'Include "info" in sections or omit sections.')
      }
      const out: Record<string, unknown> = { file }
      for (const section of new Set(sections)) {
        if (!INFO_SECTIONS.includes(section)) throw invalid("Unknown inspection section", "Use a listed PDF inspection section.")
        const flags: string[] = []
        if (section === "info") {
          if (req.sizes === true) flags.push("--sizes")
          if (req.colors === true) flags.push("--colors")
          if (req.standards === true) flags.push("--standards")
        }
        out[section] = await runner.runJson({
          command: section === "scale" ? ["scale", "show"] : [section],
          flags,
          positionals: [file],
          cwd: workspace.directory,
          signal,
        })
      }
      return out
    },

    async text(workspace: Workspace, req: TextRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const file = readPath(workspace, req.file)
      const ocr = req.ocr ?? "off"
      const format = req.format ?? "plain"
      const flags = [...pageFlags(req.pages)]
      // `words` is its own upstream subcommand; `text` takes `--format plain|markdown|json|hocr`.
      const command = format === "words" ? ["words"] : ["text"]
      if (format === "markdown") flags.push("--format=markdown")
      if (format !== "words" && req.layout === true) flags.push("--layout")
      if (ocr !== "off") flags.push(`--ocr=${ocr}`)
      if (req.lang && req.lang.length > 0) flags.push(`--lang=${req.lang.join(",")}`)
      if (req.fast === true) flags.push("--fast")
      if (req.dpi !== undefined) flags.push(`--dpi=${req.dpi}`)
      if (format === "markdown") {
        // Upstream overrides --format to JSON whenever --json is passed (apps/cli/src/cmd/text.rs), so Markdown is
        // asked for without it and the prose it writes is wrapped here with a plugin schema, never reader.text/1.
        const text = await runner.runText({ command, flags, positionals: [file], cwd: workspace.directory, signal })
        return { file, format: "markdown", text, ocr, schema: "pdf.markdown/1" }
      }
      return runner.runJson({ command, flags, positionals: [file], cwd: workspace.directory, signal })
    },

    async search(workspace: Workspace, req: SearchRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      if (req.files.length === 0) {
        throw invalid("At least one PDF file is required", "Pass one or more workspace PDF paths.")
      }
      const files = req.files.map((item) => readPath(workspace, item))

      // `--detail` and `--max` belong to `find`, and `--pattern` is its alternative to a query; naming them for
      // another mode would be silently dropped, so they are refused instead.
      if (req.mode !== "find" && (req.detail !== undefined || req.max !== undefined || req.pattern !== undefined)) {
        throw invalid(
          `"${req.mode}" takes no pattern, detail or max`,
          "Use mode find for a checked pattern kind or a detail level.",
        )
      }
      if (req.mode !== "search" && req.ocr !== undefined && req.ocr !== "off") {
        throw invalid(
          `"${req.mode}" takes no OCR mode`,
          "Use mode search to run local OCR before searching.",
        )
      }

      if (req.mode === "grep") {
        const pattern = queryValue(req.query, "pattern")
        const flags = [...pageFlags(req.pages)]
        // grep searches by regex upstream; `-F` is what asks for literal text.
        if (req.regex === false) flags.push("--fixed-strings")
        // `grep` exits 1 when nothing matched, which is an answer (no matches), not a failure.
        return runner.runJson({
          command: ["grep"],
          flags,
          positionals: [pattern, ...files],
          acceptExit: [1],
          cwd: workspace.directory,
          signal,
        })
      }

      const first = files[0]
      if (first === undefined) {
        throw invalid("At least one PDF file is required", "Pass a workspace PDF path.")
      }

      if (req.mode === "find") {
        const flags = [...pageFlags(req.pages)]
        // `--pattern` conflicts with the query positional upstream, so exactly one is passed.
        if (req.pattern !== undefined) {
          if (req.query !== undefined && req.query.trim() !== "") {
            throw invalid(
              "find takes a query or a pattern kind, not both",
              "Pass a query for text, or pattern for a checked kind such as email.",
            )
          }
          flags.push(`--pattern=${req.pattern}`)
        }
        if (req.detail !== undefined) flags.push(`--detail=${req.detail}`)
        if (req.max !== undefined) flags.push(`--max=${req.max}`)
        const query = req.pattern === undefined ? queryValue(req.query, "query") : undefined
        // find --regex reads the query as a regular expression, exactly as search does.
        if (req.pattern === undefined && req.regex === true) flags.push("--regex")
        return runner.runJson({
          command: ["find"],
          flags,
          positionals: query === undefined ? [first] : [first, query],
          cwd: workspace.directory,
          signal,
        })
      }

      const query = queryValue(req.query, "query")
      const flags = [...pageFlags(req.pages)]
      if (req.regex === true) flags.push("--regex")
      if (req.ocr !== undefined && req.ocr !== "off") flags.push(`--ocr=${req.ocr}`)
      // Upstream takes `search FILE QUERY`: the confined file is the first positional and the query the second.
      return runner.runJson({
        command: ["search"],
        flags,
        positionals: [first, query],
        cwd: workspace.directory,
        signal,
      })
    },

    async diff(workspace: Workspace, req: DiffRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const left = readPath(workspace, req.left)
      const right = readPath(workspace, req.right)
      if (req.textOnly === true && req.mode !== undefined && req.mode !== "text") {
        throw invalid("textOnly conflicts with mode", 'Use mode "text" or textOnly true, not both different modes.')
      }
      const mode = req.mode ?? (req.textOnly === true ? "text" : "changes")
      const consumePages = req.pages !== undefined || req.pagesB !== undefined
      const consumeVisualOnly = req.dpi !== undefined || req.threshold !== undefined || req.minPixels !== undefined
      const consumeText = req.context !== undefined || req.exact === true
      const consumeChanges = req.ignorePunctuation === true || req.noGraphics === true || req.noForms === true || req.annotations === true || req.anchors === true
      if (mode === "changes") {
        if (consumePages || consumeVisualOnly) throw invalid("A change-list diff takes no page selection or visual diff controls", 'Use mode "visual" for page/image comparison, or mode "text" for textdiff.')
        if (consumeText) throw invalid("A change-list diff takes no textdiff context or exact controls", 'Use mode "text" for textdiff.')
        const flags: string[] = []
        if (req.ignoreCase === true) flags.push("--ignore-case")
        if (req.ignorePunctuation === true) flags.push("--ignore-punctuation")
        if (req.noGraphics === true) flags.push("--no-graphics")
        if (req.noForms === true) flags.push("--no-forms")
        if (req.annotations === true) flags.push("--annotations")
        if (req.anchors === true) flags.push("--anchors")
        return runner.runJson({ command: ["diff"], flags, positionals: [left, right], acceptExit: [1], answerRequired: true, cwd: workspace.directory, signal })
      }
      if (mode === "text") {
        if (consumeVisualOnly) throw invalid("A text diff takes no visual diff controls", 'Use mode "visual" for dpi, threshold or visual page comparison.')
        if (consumeChanges) throw invalid("A text diff takes no change-list-only controls", 'Use mode "changes" for ignorePunctuation, graphics, forms or annotations.')
        if (req.context !== undefined && (!Number.isInteger(req.context) || req.context < 0)) throw invalid("context must be a non-negative whole number", "Pass lines of context.")
        const flags = [...pageFlags(req.pages), ...pageFlagsFor("--pages-b", req.pagesB)]
        if (req.context !== undefined) flags.push(`--context=${req.context}`)
        if (req.exact === true) flags.push("--exact")
        if (req.ignoreCase === true) flags.push("--ignore-case")
        return runner.runJson({ command: ["textdiff"], flags, positionals: [left, right], acceptExit: [1], answerRequired: true, cwd: workspace.directory, signal })
      }
      if (consumeText || consumeChanges) throw invalid("A visual diff takes no textdiff or change-list-only controls", 'Use mode "changes" or "text" for those controls.')
      if (req.dpi !== undefined && (!Number.isFinite(req.dpi) || req.dpi <= 0 || req.dpi > 2400)) throw invalid("dpi must be positive", "Pass a positive rendering resolution.")
      if (req.threshold !== undefined && (!Number.isInteger(req.threshold) || req.threshold < 0 || req.threshold > 255)) throw invalid("threshold must be 0-255", "Pass a whole number from 0 to 255.")
      if (req.minPixels !== undefined && (!Number.isInteger(req.minPixels) || req.minPixels < 0)) throw invalid("minPixels must be a non-negative whole number", "Pass a non-negative pixel count.")
      const flags = ["--schema=1", ...pageFlags(req.pages), ...pageFlagsFor("--pages-b", req.pagesB)]
      if (req.dpi !== undefined) flags.push(`--dpi=${req.dpi}`)
      if (req.threshold !== undefined) flags.push(`--threshold=${req.threshold}`)
      if (req.minPixels !== undefined) flags.push(`--min-pixels=${req.minPixels}`)
      return runner.runJson({ command: ["diff"], flags, positionals: [left, right], acceptExit: [1], answerRequired: true, cwd: workspace.directory, signal })
    },

    async render(workspace: Workspace, req: RenderRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const resolved = resolveRenderRequest(workspace, req)
      const stage = beginCommitStage(workspace, runner.limits(), [resolved.file], req.review)
      try {
        const outDir = stage.subdir("render")
        const stagedTemplate = join(outDir, resolved.template.basenameTemplate)
        const flags: string[] = [...pageFlags(req.pages), `-o=${stagedTemplate}`]
        const resolvedFormat = req.format === "jpg" ? "jpeg" : req.format
        if (resolvedFormat !== undefined) flags.push(`--format=${resolvedFormat}`)
        let sheetDir: string | undefined
        let sheetName: string | undefined
        if (resolved.sheet !== undefined) {
          sheetDir = stage.subdir("sheet")
          sheetName = posix.basename(resolved.sheet.relative)
          flags.push(`--sheet=${join(sheetDir, sheetName)}`)
        }
        if (req.dpi !== undefined) flags.push(`--dpi=${req.dpi}`)
        if (req.scale !== undefined) flags.push(`--scale=${req.scale}`)
        if (req.width !== undefined) flags.push(`--width=${req.width}`)
        if (req.height !== undefined) flags.push(`--height=${req.height}`)
        if (req.thumbnail !== undefined) flags.push(`--thumbnail=${req.thumbnail}`)
        if (req.region !== undefined) flags.push(`--region=${req.region.trim()}`)
        if (req.quality !== undefined) flags.push(`--quality=${req.quality}`)
        if (req.darkPages === true) flags.push("--dark-pages")
        if (req.background !== undefined) flags.push(`--background=${req.background}`)
        if (req.columns !== undefined) flags.push(`--columns=${req.columns}`)
        if (req.noAnnotations === true) flags.push("--no-annotations")
        const result = await stage.guard(signal, (signal) => runner.runJson({ command: ["render"], flags, positionals: [resolved.file.absolute], cwd: workspace.directory, signal }))
        const files = stage.collect(outDir)
        if (files.length === 0) throw unavailable("darkline completed without writing a render output", "Check the darkline binary and input file, then preview again.")
        const mappings: FinalMapping[] = []
        for (const file of files) {
          if (file.relative.includes("/")) throw unavailable("darkline wrote an unexpected nested render output", "Check the darkline binary and output template, then preview again.")
          if (!resolved.template.pattern.test(file.relative)) {
            throw unavailable(`darkline wrote "${file.relative}", which does not match the output template`, "Check the darkline binary and output template, then preview again.")
          }
          mappings.push({ staged: file.absolute, finalRelative: finalRelative(resolved.template.folder.relative, file.relative) })
        }
        if (resolved.template.knownOutputs.length > 0) {
          const expected = new Set(resolved.template.knownOutputs.map((output) => posix.basename(output.relative)))
          const produced = new Set(files.map((file) => file.relative))
          if (expected.size !== produced.size || [...expected].some((name) => !produced.has(name))) {
            throw unavailable("darkline did not produce the previewed render outputs", "Check the darkline binary and input file, then preview again.")
          }
        }
        if (resolved.sheet !== undefined && sheetDir !== undefined && sheetName !== undefined) {
          const sheets = stage.collect(sheetDir)
          if (sheets.length !== 1 || sheets[0]?.relative !== sheetName) {
            throw unavailable("darkline did not write the expected contact sheet", "Check the darkline binary and sheet path, then preview again.")
          }
          mappings.push({ staged: sheets[0].absolute, finalRelative: resolved.sheet.relative })
        }
        stage.finalize(mappings)
        return resultWithFinalPaths(workspace, stage, result, mappings)
      } finally {
        stage.cleanup()
      }
    },

    async transform(workspace: Workspace, req: TransformRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      let resolved = resolveTransformRequest(workspace, req)
      if (req.op === "split" && resolved.splitPending === true) {
        verifyReviewedInputs(req.review, resolved.files)
        const frozenSplit = req.review?.split
        if (req.review !== undefined && frozenSplit === undefined) {
          throw planInvalid(
            "The split preview did not freeze its expected output set",
            "Preview the split again so the exact part count, names and source pages are reviewed before commit.",
          )
        }
        const input = resolved.files[0]
        if (input === undefined) throw invalid("split needs one input file", "Pass a workspace PDF file.")
        const before = snapshotFile(input.absolute)
        const info = await runner.runJson({
          command: ["info"],
          flags: ["--no-analysis", "--no-structure"],
          positionals: [input.absolute],
          cwd: workspace.directory,
          signal,
        })
        const after = snapshotFile(input.absolute)
        if (!snapshotsMatch(before, after)) {
          throw planInvalid(`"${input.relative}" changed while its page count was read`, "Preview again before committing; the input file must stay unchanged.")
        }
        const count = info.page_count
        if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 1) {
          throw unavailable("darkline info did not report a valid page count", "Check the darkline binary and input file, then preview again.")
        }
        if (frozenSplit !== undefined && count !== frozenSplit.pageCount) {
          throw planInvalid(
            `"${input.relative}" page count changed from ${frozenSplit.pageCount} at preview to ${count} at commit; the reviewed split outputs no longer match`,
            "Preview the split again before committing; unchanged bytes do not override a changed page count or expected part set.",
          )
        }
        resolved = resolveTransformRequest(workspace, req, { pageCount: count })
        const reviewedSplit = resolved.split
        if (reviewedSplit === undefined) {
          throw planInvalid("The split expected outputs could not be resolved from the frozen plan", "Preview the split again before committing.")
        }
        verifySplitReview(req.review, reviewedSplit)
      }
      verifyReviewedInputs(req.review, resolved.files)
      if (resolved.checkOnly) {
        const first = resolved.files[0]?.absolute
        if (first === undefined) throw invalid("At least one input file is required", "Pass one or more workspace files.")
        if (req.op === "repair") {
          return runner.runJson({
            command: ["repair"],
            flags: ["--check"],
            positionals: [first],
            acceptExit: [1],
            answerRequired: true,
            cwd: workspace.directory,
            signal,
          })
        }
        return runner.runJson({ command: ["pdfa"], flags: ["--check"], positionals: [first], cwd: workspace.directory, signal })
      }
      const stage = beginCommitStage(workspace, runner.limits(), resolved.files, req.review)
      try {
        if (resolved.split !== undefined) {
          const split = resolved.split
          const outDir = stage.subdir("out")
          const stagedTemplate = join(outDir, split.basenameTemplate)
          const flags: string[] = [`-o=${stagedTemplate}`]
          if (req.every !== undefined) flags.push(`--every=${req.every}`)
          if (req.at !== undefined) flags.push(`--at=${req.at}`)
          if (req.ranges !== undefined) flags.push(`--ranges=${req.ranges}`)
          if (req.outline !== undefined) flags.push(`--outline=${req.outline}`)
          const firstFile = resolved.files[0]
          if (firstFile === undefined) throw invalid("split needs one input file", "Pass a workspace PDF file.")
          const result = await stage.guard(signal, (signal) => runner.runJson({ command: ["split"], flags, positionals: [firstFile.absolute], cwd: workspace.directory, signal }))
          const files = stage.collect(outDir)
          const expected = new Set(split.parts.map((part) => part.name))
          const produced = new Set(files.map((file) => file.relative))
          const missing = [...expected].filter((name) => !produced.has(name))
          const extra = [...produced].filter((name) => !expected.has(name))
          if (files.length !== expected.size || missing.length > 0 || extra.length > 0 || files.some((file) => file.relative.includes("/"))) {
            throw unavailable(
              `darkline split did not produce the exact ${expected.size} previewed part(s)${missing.length > 0 ? `; missing ${missing.join(", ")}` : ""}${extra.length > 0 ? `; unexpected ${extra.join(", ")}` : ""}`,
              "Check the split options and template, then preview again; no partial split was installed.",
            )
          }
          const mappings: FinalMapping[] = files.map((file) => ({
            staged: file.absolute,
            finalRelative: finalRelative(split.folder.relative, file.relative),
          }))
          stage.finalize(mappings)
          return resultWithFinalPaths(workspace, stage, result, mappings)
        }
        if (resolved.splitPending === true) throw unavailable("Split page metadata was not available", "Preview and commit the split again.")
        const output = resolved.output
        const staged = singleStagedOutput(stage, output)
        const flags: string[] = [`-o=${staged.staged}`]
        const positionals = resolved.files.map((file) => file.absolute)
        let command: string[]
        switch (req.op) {
          case "overlay":
            command = ["overlay"]
            break
          case "replace_pages":
            command = ["replace-pages"]
            flags.push("--match=label")
            break
          case "edit_cell": {
            const cell = req.cell
            if (!cell) throw invalid("Missing table cell", "Pass cell with the location and new text.")
            command = ["edit-table"]
            flags.push(`--page=${cell.page}`, `--table=${cell.table}`, `--cell=${cell.row},${cell.column}`, `--text=${cell.text}`)
            break
          }
          case "measure_length": {
            const length = req.length
            if (!length) throw invalid("Missing dimension", "Pass length with the page, points and unit.")
            // Darkline rejects --unit on a calibrated page. Read the actual page from the reviewed input.
            const scale = await runner.runJson({
              command: ["scale", "show"], flags: [`--pages=${length.page}`], positionals, cwd: workspace.directory, signal,
            })
            const page = Array.isArray(scale.pages) && scale.pages.length === 1 ? scale.pages[0] : undefined
            if (page?.page !== length.page || typeof page.calibrated !== "boolean") {
              throw unavailable("Darkline did not report the requested page scale", "Check the page and inspect its scale before measuring.")
            }
            command = ["measure", "add"]
            flags.push("--kind=length", `--page=${length.page}`, `--points=${length.x1},${length.y1};${length.x2},${length.y2}`)
            if (!page.calibrated) flags.push(`--unit=${length.unit}`)
            break
          }
          case "merge": {
            if (req.outline !== undefined) flags.push(`--outline=${req.outline}`)
            command = ["merge"]
            break
          }
          case "pages": {
            flags.push(...pageFlags(req.pages ?? "all"))
            if (req.deletePages !== undefined) flags.push(`--delete=${req.deletePages}`)
            if (req.reverse === true) flags.push("--reverse")
            if (req.degrees !== undefined) flags.push(`--rotate=${req.degrees}`)
            if (req.outline !== undefined) flags.push(`--outline=${req.outline}`)
            command = ["pages"]
            positionals.splice(1)
            break
          }
          case "rotate": {
            flags.push(`--degrees=${req.degrees}`)
            if (req.absolute === true) flags.push("--absolute")
            flags.push(...pageFlags(req.pages))
            command = ["rotate"]
            positionals.splice(1)
            break
          }
          case "crop": {
            if (req.box !== undefined) flags.push(`--box=${req.box}`)
            flags.push(...pageFlags(req.pages))
            command = ["crop"]
            positionals.splice(1)
            break
          }
          case "resize": {
            flags.push(`--size=${req.size}`)
            if (req.center === true) flags.push("--center")
            flags.push(...pageFlags(req.pages))
            command = ["resize"]
            positionals.splice(1)
            break
          }
          case "compress": {
            if (req.quality !== undefined) flags.push(`--quality=${req.quality}`)
            if (req.images === true) flags.push("--images")
            if (req.maxDpi !== undefined) flags.push(`--max-dpi=${req.maxDpi}`)
            if (req.linearize === true) flags.push("--linearize")
            command = ["compress"]
            positionals.splice(1)
            break
          }
          case "repair":
            command = ["repair"]
            positionals.splice(1)
            break
          case "images_to_pdf": {
            if (req.pageSize !== undefined) flags.push(`--page-size=${req.pageSize}`)
            if (req.margin !== undefined) flags.push(`--margin=${req.margin}`)
            if (req.landscape === true) flags.push("--landscape")
            command = ["images-to-pdf"]
            break
          }
          case "nup": {
            if (req.perSheet !== undefined) flags.push(`--per-sheet=${req.perSheet}`)
            if (req.sheet !== undefined) flags.push(`--sheet=${req.sheet}`)
            if (req.landscape === true) flags.push("--landscape")
            if (req.order !== undefined) flags.push(`--order=${req.order}`)
            if (req.gutter !== undefined) flags.push(`--gutter=${req.gutter}`)
            if (req.margin !== undefined) flags.push(`--margin=${req.margin}`)
            if (req.noAutoRotate === true) flags.push("--no-auto-rotate")
            flags.push(...pageFlags(req.pages))
            command = ["nup"]
            positionals.splice(1)
            break
          }
          case "booklet": {
            if (req.sheet !== undefined) flags.push(`--sheet=${req.sheet}`)
            if (req.rtl === true) flags.push("--rtl")
            if (req.gutter !== undefined) flags.push(`--gutter=${req.gutter}`)
            if (req.margin !== undefined) flags.push(`--margin=${req.margin}`)
            flags.push(...pageFlags(req.pages))
            command = ["booklet"]
            positionals.splice(1)
            break
          }
          case "margins": {
            if (req.all !== undefined) flags.push(`--all=${req.all}`)
            if (req.top !== undefined) flags.push(`--top=${req.top}`)
            if (req.right !== undefined) flags.push(`--right=${req.right}`)
            if (req.bottom !== undefined) flags.push(`--bottom=${req.bottom}`)
            if (req.left !== undefined) flags.push(`--left=${req.left}`)
            if (req.centre === true) flags.push("--centre")
            flags.push(...pageFlags(req.pages))
            command = ["margins"]
            positionals.splice(1)
            break
          }
          case "greyscale": {
            if (req.noMarkup === true) flags.push("--no-markup")
            flags.push(...pageFlags(req.pages))
            command = ["greyscale"]
            positionals.splice(1)
            break
          }
          case "pdfa":
            command = ["pdfa"]
            positionals.splice(1)
            break
          case "remove_watermarks": {
            const selection = req.remove?.trim() || "all"
            flags.push(`--remove=${selection}`)
            command = ["watermarks"]
            positionals.splice(1)
            break
          }
          case "accessibility_repair": {
            const alts = req.alts ?? []
            const decoratives = req.decoratives ?? []
            if (req.title !== undefined) flags.push(`--title=${req.title}`)
            if (req.lang !== undefined) flags.push(`--lang=${req.lang}`)
            if (req.noAuto === true) flags.push("--no-auto")
            for (const alt of alts) flags.push(`--alt=${alt}`)
            for (const decoration of decoratives) flags.push(`--decorative=${decoration}`)
            command = ["accessibility-repair"]
            positionals.splice(1)
            break
          }
          default:
            throw invalid(`"${String(req.op)}" is not a transform this plugin runs`, "Use a listed transform operation.")
        }
        const result = await stage.guard(signal, (signal) => runner.runJson({ command, flags, positionals, cwd: workspace.directory, signal }))
        const files = stage.collect(staged.dir)
        if (files.length !== 1 || files[0]?.relative !== staged.expectedName) {
          throw unavailable("darkline did not write the expected output file", "Check the darkline binary and output path, then preview again.")
        }
        const mappings: FinalMapping[] = [{ staged: files[0].absolute, finalRelative: output.relative }]
        stage.finalize(mappings)
        return resultWithFinalPaths(workspace, stage, result, mappings)
      } finally {
        stage.cleanup()
      }
    },

    async exportPdf(workspace: Workspace, req: ExportRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const resolved = resolveExportRequest(workspace, req)
      const stage = beginCommitStage(workspace, runner.limits(), [resolved.file], req.review)
      try {
        const outDir = stage.subdir("out")
        const stagedOut = join(outDir, `output${extensionOf(resolved.output.relative)}`)
        const flags: string[] = [`--to=${req.to}`, `-o=${stagedOut}`, ...pageFlags(req.pages)]
        let figuresStage: string | undefined
        if (resolved.figuresDir !== undefined) {
          figuresStage = stage.subdir("figures")
          flags.push(`--images-dir=${figuresStage}`)
        }
        if (req.images !== undefined) flags.push(`--images=${req.images}`)
        if (req.pageMarkers === true) flags.push("--page-markers")
        if (req.frontMatter === true) flags.push("--front-matter")
        if (req.textMode !== undefined) flags.push(`--text-mode=${req.textMode}`)
        if (req.pageBreaks !== undefined) flags.push(`--page-breaks=${req.pageBreaks}`)
        if (req.keepFurniture === true) flags.push("--keep-furniture")
        if (req.tables !== undefined) flags.push(`--tables=${req.tables}`)
        if (req.sheets !== undefined) flags.push(`--sheets=${req.sheets}`)
        if (req.ocr !== undefined) flags.push(`--ocr=${req.ocr}`)
        if (req.lang !== undefined && req.lang.length > 0) flags.push(`--lang=${req.lang.join(",")}`)
        if (req.fast === true) flags.push("--fast")
        if (req.dpi !== undefined) flags.push(`--dpi=${req.dpi}`)
        const result = await stage.guard(signal, (signal) => runner.runJson({ command: ["export"], flags, positionals: [resolved.file.absolute], cwd: workspace.directory, signal }))
        const mappings: FinalMapping[] = [{ staged: stagedOut, finalRelative: resolved.output.relative }]
        if (resolved.figuresDir !== undefined && figuresStage !== undefined) {
          const figures = stage.collect(figuresStage)
          const figureNames = new Set<string>()
          for (const figure of figures) {
            if (figure.relative.includes("/")) throw unavailable("darkline wrote an unexpected nested figure output", "Check the darkline binary and export options, then preview again.")
            figureNames.add(figure.relative)
            mappings.push({ staged: figure.absolute, finalRelative: finalRelative(resolved.figuresDir.relative, figure.relative) })
          }
          const href = markdownHref(resolved.output.relative, resolved.figuresDir.relative)
          rewriteMarkdownFigures(stagedOut, figuresStage, href, figureNames, result)
        }
        const outputs = stage.collect(outDir)
        if (outputs.length !== 1 || outputs[0]?.absolute !== stagedOut) {
          throw unavailable("darkline did not write the expected export file", "Check the darkline binary and output path, then preview again.")
        }
        stage.finalize(mappings)
        return resultWithFinalPaths(workspace, stage, result, mappings)
      } finally {
        stage.cleanup()
      }
    },

    async annotate(workspace: Workspace, req: AnnotateRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const resolved = resolveAnnotateRequest(workspace, req)
      const stage = beginCommitStage(workspace, runner.limits(), [resolved.file], req.review)
      try {
        const staged = singleStagedOutput(stage, resolved.output)
        const flags: string[] = [`-o=${staged.staged}`]
        const command: string[] = [req.op]
        switch (req.op) {
          case "annotate": {
            command.push("add")
            flags.push(`--page=${req.page}`, `--type=${req.type}`)
            if (req.box !== undefined) flags.push(`--box=${req.box}`)
            if (req.text !== undefined) flags.push(`--text=${req.text}`)
            if (req.color !== undefined) flags.push(`--color=${req.color}`)
            if (req.fill !== undefined) flags.push(`--fill=${req.fill}`)
            if (req.opacity !== undefined) flags.push(`--opacity=${req.opacity}`)
            if (req.size !== undefined) flags.push(`--size=${req.size}`)
            if (req.author !== undefined) flags.push(`--author=${req.author}`)
            if (req.subject !== undefined) flags.push(`--subject=${req.subject}`)
            break
          }
          case "stamp": {
            flags.push(`--text=${req.text}`, ...pageFlags(req.pages))
            if (req.diagonal === true) flags.push("--diagonal")
            if (req.position !== undefined) flags.push(`--position=${req.position}`)
            if (req.size !== undefined) flags.push(`--size=${req.size}`)
            if (req.color !== undefined) flags.push(`--color=${req.color}`)
            if (req.opacity !== undefined) flags.push(`--opacity=${req.opacity}`)
            if (req.rotate !== undefined) flags.push(`--rotate=${req.rotate}`)
            if (req.under === true) flags.push("--under")
            break
          }
          case "number": {
            if (req.start !== undefined) flags.push(`--start=${req.start}`)
            if (req.bates !== undefined) flags.push(`--bates=${req.bates}`)
            if (req.digits !== undefined) flags.push(`--digits=${req.digits}`)
            if (req.numberFormat !== undefined) flags.push(`--format=${req.numberFormat}`)
            if (req.position !== undefined) flags.push(`--position=${req.position}`)
            if (req.size !== undefined) flags.push(`--size=${req.size}`)
            if (req.color !== undefined) flags.push(`--color=${req.color}`)
            if (req.opacity !== undefined) flags.push(`--opacity=${req.opacity}`)
            flags.push(...pageFlags(req.pages))
            break
          }
          case "link": {
            command.push("add")
            flags.push(`--page=${req.page}`, `--box=${req.box}`)
            if (req.uri !== undefined) flags.push(`--uri=${req.uri}`)
            if (req.gotoPage !== undefined) flags.push(`--goto-page=${req.gotoPage}`)
            if (req.dest !== undefined) flags.push(`--dest=${req.dest}`)
            break
          }
          case "metadata": {
            command.push("set")
            if (req.title !== undefined) flags.push(`--title=${req.title}`)
            if (req.author !== undefined) flags.push(`--author=${req.author}`)
            if (req.subject !== undefined) flags.push(`--subject=${req.subject}`)
            if (req.keywords !== undefined) flags.push(`--keywords=${req.keywords}`)
            break
          }
          case "header_footer": {
            command[0] = "header-footer"
            const slots = [
              req.topLeft !== undefined && req.topLeft !== "" ? `--top-left=${req.topLeft}` : undefined,
              req.topCenter !== undefined && req.topCenter !== "" ? `--top-center=${req.topCenter}` : undefined,
              req.topRight !== undefined && req.topRight !== "" ? `--top-right=${req.topRight}` : undefined,
              req.bottomLeft !== undefined && req.bottomLeft !== "" ? `--bottom-left=${req.bottomLeft}` : undefined,
              req.bottomCenter !== undefined && req.bottomCenter !== "" ? `--bottom-center=${req.bottomCenter}` : undefined,
              req.bottomRight !== undefined && req.bottomRight !== "" ? `--bottom-right=${req.bottomRight}` : undefined,
            ].filter((slot): slot is string => slot !== undefined)
            flags.push(...slots, ...pageFlags(req.pages))
            if (req.date !== undefined) flags.push(`--date=${req.date}`)
            if (req.size !== undefined) flags.push(`--size=${req.size}`)
            if (req.margin !== undefined) flags.push(`--margin=${req.margin}`)
            if (req.opacity !== undefined) flags.push(`--opacity=${req.opacity}`)
            if (req.skipFirst === true) flags.push("--skip-first")
            break
          }
          default:
            throw invalid(`"${String(req.op)}" is not an annotation this plugin runs`, "Use annotate, stamp, number, link, metadata or header_footer.")
        }
        const result = await stage.guard(signal, (signal) => runner.runJson({ command, flags, positionals: [resolved.file.absolute], cwd: workspace.directory, signal }))
        const files = stage.collect(staged.dir)
        if (files.length !== 1 || files[0]?.relative !== staged.expectedName) {
          throw unavailable("darkline did not write the expected annotated file", "Check the darkline binary and output path, then preview again.")
        }
        const mappings: FinalMapping[] = [{ staged: files[0].absolute, finalRelative: resolved.output.relative }]
        stage.finalize(mappings)
        return resultWithFinalPaths(workspace, stage, result, mappings)
      } finally {
        stage.cleanup()
      }
    },

    async form(workspace: Workspace, req: FormRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const resolved = resolveFormRequest(workspace, req)
      const stage = beginCommitStage(workspace, runner.limits(), [resolved.file], req.review)
      try {
        const staged = singleStagedOutput(stage, resolved.output)
        const flags: string[] = [`-o=${staged.staged}`]
        const command: string[] = ["form", req.op]
        if (req.op === "flatten") {
          flags.push(...pageFlags(req.pages))
          if (req.annotations === true) flags.push("--annotations")
        } else {
          for (const [name, value] of Object.entries(req.fields ?? {})) flags.push(`--set=${name}=${String(value)}`)
          flags.push("--no-scripts")
        }
        const result = await stage.guard(signal, (signal) => runner.runJson({ command, flags, positionals: [resolved.file.absolute], cwd: workspace.directory, signal }))
        const files = stage.collect(staged.dir)
        if (files.length !== 1 || files[0]?.relative !== staged.expectedName) {
          throw unavailable("darkline did not write the expected form file", "Check the darkline binary and output path, then preview again.")
        }
        const mappings: FinalMapping[] = [{ staged: files[0].absolute, finalRelative: resolved.output.relative }]
        stage.finalize(mappings)
        return resultWithFinalPaths(workspace, stage, result, mappings)
      } finally {
        stage.cleanup()
      }
    },

    async redact(workspace: Workspace, req: RedactRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const resolved = resolveRedactRequest(workspace, req)
      const stage = beginCommitStage(workspace, runner.limits(), [resolved.file], req.review)
      try {
        const staged = singleStagedOutput(stage, resolved.output)
        const flags: string[] = [`-o=${staged.staged}`, ...pageFlags(req.pages)]
        for (const value of req.text ?? []) flags.push(`--text=${value}`)
        for (const value of req.pattern ?? []) flags.push(`--pattern=${value}`)
        for (const value of req.regex ?? []) flags.push(`--regex=${value}`)
        for (const value of req.area ?? []) flags.push(`--area=${value.trim()}`)
        for (const value of req.id ?? []) flags.push(`--id=${value.trim()}`)
        if (req.fill !== undefined) flags.push(`--fill=${req.fill.trim()}`)
        if (req.allowIncomplete === true) flags.push("--allow-incomplete")
        if (req.removeHidden !== false) flags.push("--remove-hidden")
        const result = await stage.guard(signal, (signal) => runner.runJson({ command: ["redact"], flags, positionals: [resolved.file.absolute], cwd: workspace.directory, signal }))
        const files = stage.collect(staged.dir)
        if (files.length !== 1 || files[0]?.relative !== staged.expectedName) {
          throw unavailable("darkline did not write the expected redacted file", "Check the darkline binary and output path, then preview again.")
        }
        const mappings: FinalMapping[] = [{ staged: files[0].absolute, finalRelative: resolved.output.relative }]
        stage.finalize(mappings)
        return resultWithFinalPaths(workspace, stage, result, mappings)
      } finally {
        stage.cleanup()
      }
    },

  }
}
