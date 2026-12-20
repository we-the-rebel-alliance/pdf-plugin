/**
 * Darkline CLI provider: translates typed `PdfProvider` requests into confined, validated `darkline` invocations.
 *
 * The positional order and every flag are the pinned upstream clap definitions' own
 * (`anomalyco/darkline@9709f6dc7c790b9cce61b83821996efe228cff5f`, `apps/cli/src/cmd/`):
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
import { dirname } from "node:path"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { confineFiguresDir, confinePath, ensureConfinedDir, type ConfinedPath, type Workspace } from "../confine.ts"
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

/** One token of an upstream page selection: `3`, `1-5`, `3-`, `-2`, `last`, `last-2`, `odd`, `even` or `all`. */
const PAGE_TOKEN = /^(?:all|odd|even|last|\d+|last-\d+|\d+-last|\d*-\d*)$/
const MAX_QUERY = 4_096

function invalid(what: string, next: string): SourceError {
  return new SourceError({ code: "INPUT_INVALID", what, next })
}

/** `--pages`, checked against the forms upstream accepts, so no flag or path can ride in on it. */
function pageFlags(pages: string | undefined): string[] {
  if (pages === undefined) return []
  const trimmed = pages.trim()
  if (trimmed === "") return []
  const tokens = trimmed.split(",").map((token) => token.trim())
  if (tokens.some((token) => token === "" || !PAGE_TOKEN.test(token))) {
    throw invalid(
      `Invalid page selection "${pages}"`,
      'Use 1-based pages or ranges such as "1-3,5", plus "last", "odd", "even" or "all".',
    )
  }
  return [`--pages=${tokens.join(",")}`]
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

function parentDirOf(filePath: string): string {
  const dir = dirname(filePath)
  return dir === "" ? "." : dir
}

/** Confine an absolute or relative path once, and pass the absolute path to the CLI. */
function readPath(workspace: Workspace, path: string): string {
  return confinePath(workspace, path, "read").absolute
}

/** Confine a file to write once, creating its folder, and pass the absolute path to the CLI. */
function writePath(workspace: Workspace, path: string): string {
  ensureConfinedDir(workspace, parentDirOf(path))
  return confinePath(workspace, path, "write").absolute
}

/**
 * The folder an export will write its figures into, checked and confined, or undefined when it writes none.
 *
 * The folder is returned only when a figure will be written to it, and it is never created here: upstream makes it
 * when it has a figure for it, so a document with no figures leaves nothing behind. `confineFiguresDir` refuses a
 * link, a plain file, or a folder holding anything, because the writer picks the file names and would otherwise
 * follow a link planted at one of them.
 */
function figuresDirFor(workspace: Workspace, req: ExportRequest): ConfinedPath | undefined {
  // `--images none` writes no figures, and only Markdown writes them at all.
  if (req.to !== "md" || req.images === "none") return undefined
  return confineFiguresDir(workspace, req.imagesDir ?? siblingImagesDir(req.outPath))
}

/** The folder upstream writes figures to when none is named: `<output stem>_images`, beside the output. */
function siblingImagesDir(outPath: string): string {
  const at = outPath.lastIndexOf("/")
  const folder = at === -1 ? "" : outPath.slice(0, at + 1)
  const name = at === -1 ? outPath : outPath.slice(at + 1)
  const dot = name.lastIndexOf(".")
  // A leading dot names a hidden file, not an extension, so `.md` keeps its whole name as the stem.
  const stem = dot <= 0 ? name : name.slice(0, dot)
  return `${folder}${stem}_images`
}

/** Confine a `split` output template: its folder is real, its `{n}` part is upstream's own placeholder. */
function templatePath(workspace: Workspace, template: string): string {
  if (!template.includes("{n}") && !template.includes("{start}")) {
    throw invalid(
      `The split output "${template}" has no {n} part`,
      "Name the parts, for example outputs/part-{n}.pdf.",
    )
  }
  ensureConfinedDir(workspace, parentDirOf(template))
  const confined = confinePath(workspace, template, "write")
  return confined.absolute
}

const DEFAULT_SPLIT_TEMPLATE = "{stem}-{n}.pdf"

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
      for (const section of sections) {
        const flags: string[] = []
        if (section === "info") {
          if (req.sizes === true) flags.push("--sizes")
          if (req.colors === true) flags.push("--colors")
          if (req.standards === true) flags.push("--standards")
        }
        out[section] = await runner.runJson({
          command: [section],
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
        // asked for without it and the prose it writes is wrapped here, in the shape every other format answers.
        const text = await runner.runText({ command, flags, positionals: [file], cwd: workspace.directory, signal })
        return { file, format: "markdown", text, ocr, schema: "reader.text/1" }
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
        const answer = await runner.runJson({
          command: ["grep"],
          flags,
          positionals: [pattern, ...files],
          acceptExit: [1],
          cwd: workspace.directory,
          signal,
        })
        return Object.keys(answer).length === 0 ? { matches: [], records: [] } : answer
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
      const command = req.textOnly === true ? ["textdiff"] : ["diff"]
      if (command[0] === "diff" && req.pages !== undefined) {
        // `diff --json` compares the whole documents and never reads `--pages` (apps/cli/src/cmd/diff.rs, the change
        // list), so passing one would look like it narrowed the comparison when it did not. Only `textdiff` honours it.
        throw invalid(
          "A whole-document diff takes no page selection",
          "Compare every page, or set textOnly true for a page-by-page text diff, which does take pages.",
        )
      }
      const flags = [...pageFlags(req.pages)]
      // Upstream writes the whole change list to stdout and then exits 1 when the two documents differ
      // (apps/cli/src/cmd/diff.rs), so a difference is an answer, as grep's exit 1 is. A run that fails before it
      // prints has no answer, which `run` refuses rather than reading as an empty one.
      return runner.runJson({ command, flags, positionals: [left, right], acceptExit: [1], answerRequired: true, cwd: workspace.directory, signal })
    },

    async render(workspace: Workspace, req: RenderRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const file = readPath(workspace, req.file)
      const format = req.format ?? "png"
      const extension = format === "jpeg" ? "jpg" : format === "webp" ? "webp" : "png"
      const flags: string[] = [...pageFlags(req.pages), `--format=${format}`]
      // `-o` is the output template upstream expands with `{page}` and `{stem}`.
      const output = writePath(workspace, req.output.endsWith(`.${extension}`) ? req.output : `${req.output}.${extension}`)
      flags.push(`-o=${output}`)
      if (req.sheet !== undefined) flags.push(`--sheet=${writePath(workspace, req.sheet)}`)
      if (req.dpi !== undefined) flags.push(`--dpi=${req.dpi}`)
      if (req.scale !== undefined) flags.push(`--scale=${req.scale}`)
      if (req.thumbnail !== undefined) flags.push(`--thumbnail=${req.thumbnail}`)
      if (req.quality !== undefined) flags.push(`--quality=${req.quality}`)
      if (req.darkPages === true) flags.push("--dark-pages")
      if (req.background !== undefined) flags.push(`--background=${req.background}`)
      if (req.columns !== undefined) flags.push(`--columns=${req.columns}`)
      return runner.runJson({ command: ["render"], flags, positionals: [file], cwd: workspace.directory, signal })
    },

    async transform(workspace: Workspace, req: TransformRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      if (req.files.length === 0) {
        throw invalid("At least one input file is required", "Pass one or more workspace files.")
      }
      const files = req.files.map((item) => readPath(workspace, item))

      if (req.op === "split") {
        const template = templatePath(workspace, req.outPath ?? DEFAULT_SPLIT_TEMPLATE)
        const flags: string[] = [`-o=${template}`]
        if (req.every !== undefined) flags.push(`--every=${req.every}`)
        if (req.at !== undefined) flags.push(`--at=${req.at}`)
        if (req.ranges !== undefined) flags.push(`--ranges=${req.ranges}`)
        if (req.outline !== undefined) flags.push(`--outline=${req.outline}`)
        return runner.runJson({ command: ["split"], flags, positionals: [files[0] as string], cwd: workspace.directory, signal })
      }

      // `repair --check` and `pdfa --check` report without writing, and clap refuses `--check` with `-o`.
      if (req.op === "repair" && req.checkOnly === true) {
        return runner.runJson({
          command: ["repair"],
          flags: ["--check"],
          positionals: [files[0] as string],
          acceptExit: [1],
          answerRequired: true,
          cwd: workspace.directory,
          signal,
        })
      }
      if (req.op === "pdfa" && req.checkOnly === true) {
        return runner.runJson({
          command: ["pdfa"],
          flags: ["--check"],
          positionals: [files[0] as string],
          cwd: workspace.directory,
          signal,
        })
      }

      if (req.outPath === undefined) {
        throw invalid(`"${req.op}" needs an output path`, "Pass outPath for the result.")
      }
      const out = writePath(workspace, req.outPath)
      const flags: string[] = [`-o=${out}`]

      switch (req.op) {
        case "merge": {
          if (req.outline !== undefined) flags.push(`--outline=${req.outline}`)
          return runner.runJson({ command: ["merge"], flags, positionals: files, cwd: workspace.directory, signal })
        }
        case "pages": {
          flags.push(...pageFlags(req.pages ?? "all"))
          if (req.deletePages !== undefined) flags.push(`--delete=${req.deletePages}`)
          if (req.reverse === true) flags.push("--reverse")
          if (req.degrees !== undefined) flags.push(`--rotate=${req.degrees}`)
          if (req.outline !== undefined) flags.push(`--outline=${req.outline}`)
          return runner.runJson({ command: ["pages"], flags, positionals: [files[0] as string], cwd: workspace.directory, signal })
        }
        case "rotate": {
          if (req.degrees === undefined) {
            throw invalid("rotate needs degrees", "Pass degrees as 90, 180 or 270.")
          }
          flags.push(`--degrees=${req.degrees}`)
          if (req.absolute === true) flags.push("--absolute")
          flags.push(...pageFlags(req.pages))
          return runner.runJson({ command: ["rotate"], flags, positionals: [files[0] as string], cwd: workspace.directory, signal })
        }
        case "crop": {
          if (req.box !== undefined) flags.push(`--box=${req.box}`)
          flags.push(...pageFlags(req.pages))
          return runner.runJson({ command: ["crop"], flags, positionals: [files[0] as string], cwd: workspace.directory, signal })
        }
        case "resize": {
          if (req.size === undefined) {
            throw invalid("resize needs a size", "Pass the target paper as a4, letter or WxH such as 210x297mm.")
          }
          flags.push(`--size=${req.size}`)
          if (req.center === true) flags.push("--center")
          flags.push(...pageFlags(req.pages))
          return runner.runJson({ command: ["resize"], flags, positionals: [files[0] as string], cwd: workspace.directory, signal })
        }
        case "compress": {
          if (req.quality !== undefined) {
            if (req.images !== true) {
              throw invalid("compress takes a quality only with images", "Set images true to re-encode images at this quality.")
            }
            if (!Number.isInteger(req.quality) || req.quality < 1 || req.quality > 100) {
              throw invalid(`Quality ${req.quality} is outside 1-100`, "Pass a whole number between 1 and 100.")
            }
            flags.push(`--quality=${req.quality}`)
          }
          if (req.images === true) flags.push("--images")
          if (req.maxDpi !== undefined) flags.push(`--max-dpi=${req.maxDpi}`)
          if (req.linearize === true) flags.push("--linearize")
          return runner.runJson({ command: ["compress"], flags, positionals: [files[0] as string], cwd: workspace.directory, signal })
        }
        case "repair": {
          return runner.runJson({ command: ["repair"], flags, positionals: [files[0] as string], cwd: workspace.directory, signal })
        }
        case "images_to_pdf": {
          if (req.pageSize !== undefined) flags.push(`--page-size=${req.pageSize}`)
          if (req.margin !== undefined) flags.push(`--margin=${req.margin}`)
          if (req.landscape === true) flags.push("--landscape")
          return runner.runJson({ command: ["images-to-pdf"], flags, positionals: files, cwd: workspace.directory, signal })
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
          return runner.runJson({ command: ["nup"], flags, positionals: [files[0] as string], cwd: workspace.directory, signal })
        }
        case "booklet": {
          if (req.sheet !== undefined) flags.push(`--sheet=${req.sheet}`)
          if (req.rtl === true) flags.push("--rtl")
          if (req.gutter !== undefined) flags.push(`--gutter=${req.gutter}`)
          if (req.margin !== undefined) flags.push(`--margin=${req.margin}`)
          flags.push(...pageFlags(req.pages))
          return runner.runJson({ command: ["booklet"], flags, positionals: [files[0] as string], cwd: workspace.directory, signal })
        }
        case "margins": {
          if (
            req.all === undefined &&
            req.top === undefined &&
            req.right === undefined &&
            req.bottom === undefined &&
            req.left === undefined
          ) {
            throw invalid("margins needs at least one margin value", "Pass all, or top/right/bottom/left in points.")
          }
          if (req.all !== undefined) flags.push(`--all=${req.all}`)
          if (req.top !== undefined) flags.push(`--top=${req.top}`)
          if (req.right !== undefined) flags.push(`--right=${req.right}`)
          if (req.bottom !== undefined) flags.push(`--bottom=${req.bottom}`)
          if (req.left !== undefined) flags.push(`--left=${req.left}`)
          if (req.centre === true) flags.push("--centre")
          flags.push(...pageFlags(req.pages))
          return runner.runJson({ command: ["margins"], flags, positionals: [files[0] as string], cwd: workspace.directory, signal })
        }
        case "greyscale": {
          if (req.noMarkup === true) flags.push("--no-markup")
          flags.push(...pageFlags(req.pages))
          return runner.runJson({ command: ["greyscale"], flags, positionals: [files[0] as string], cwd: workspace.directory, signal })
        }
        case "pdfa": {
          return runner.runJson({ command: ["pdfa"], flags, positionals: [files[0] as string], cwd: workspace.directory, signal })
        }
        case "remove_watermarks": {
          const sel = req.remove?.trim() || "all"
          flags.push(`--remove=${sel}`)
          return runner.runJson({ command: ["watermarks"], flags, positionals: [files[0] as string], cwd: workspace.directory, signal })
        }
        case "accessibility_repair": {
          const alts = req.alts ?? []
          const decoratives = req.decoratives ?? []
          if (req.noAuto === true && req.title === undefined && req.lang === undefined && alts.length === 0 && decoratives.length === 0) {
            throw invalid(
              "accessibility_repair has nothing to do",
              "Omit noAuto for automatic repairs, or pass title, lang, alts, or decoratives.",
            )
          }
          if (req.title !== undefined) flags.push(`--title=${req.title}`)
          if (req.lang !== undefined) flags.push(`--lang=${req.lang}`)
          if (req.noAuto === true) flags.push("--no-auto")
          for (const alt of alts) {
            if (!/^[1-9]\d*:[1-9]\d*=[^\0]+$/u.test(alt.trim())) {
              throw invalid(`Invalid alt text fix "${alt}"`, "Use PAGE:INDEX=TEXT with 1-based page and index.")
            }
            flags.push(`--alt=${alt.trim()}`)
          }
          for (const dec of decoratives) {
            if (!/^[1-9]\d*:[1-9]\d*$/u.test(dec.trim())) {
              throw invalid(`Invalid decorative figure fix "${dec}"`, "Use PAGE:INDEX with 1-based page and index.")
            }
            flags.push(`--decorative=${dec.trim()}`)
          }
          return runner.runJson({ command: ["accessibility-repair"], flags, positionals: [files[0] as string], cwd: workspace.directory, signal })
        }
        default: {
          throw invalid(`"${String(req.op)}" is not a transform this plugin runs`, "Use a listed transform operation.")
        }
      }
    },

    async exportPdf(workspace: Workspace, req: ExportRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const file = readPath(workspace, req.file)
      const out = writePath(workspace, req.outPath)
      const flags: string[] = [`--to=${req.to}`, `-o=${out}`, ...pageFlags(req.pages)]
      // Upstream writes figures to `<output stem>_images` beside the output whenever `--to md` has an output file and
      // `--images` does not say `none` (`apps/cli/src/cmd/export.rs`: `images.unwrap_or(Dir)`), so leaving `images`
      // out is the common case and still writes there. Whatever folder it will be is checked strictly and named
      // explicitly: an export writes `image-<object>.<ext>` by name, and that write follows a link planted at one of
      // those names, so the folder must be a real, empty directory or not exist at all.
      const figures = figuresDirFor(workspace, req)
      if (figures !== undefined) flags.push(`--images-dir=${figures.absolute}`)
      if (req.images !== undefined) flags.push(`--images=${req.images}`)
      if (req.pageMarkers === true) flags.push("--page-markers")
      return runner.runJson({ command: ["export"], flags, positionals: [file], cwd: workspace.directory, signal })
    },

    async annotate(workspace: Workspace, req: AnnotateRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const file = readPath(workspace, req.file)
      const out = writePath(workspace, req.outPath)
      const flags: string[] = [`-o=${out}`]
      const command: string[] = [req.op]

      switch (req.op) {
        case "annotate": {
          // `annotate add FILE --page N --type TYPE [--box x,y,w,h] [--text TEXT]`
          command.push("add")
          if (req.page === undefined) {
            throw invalid("annotate needs a page", "Pass the 1-based page the annotation sits on.")
          }
          flags.push(`--page=${req.page}`)
          if (req.type === undefined) {
            throw invalid("annotate needs a type", "Pass type as highlight, underline, note, square and so on.")
          }
          flags.push(`--type=${req.type}`)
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
          if (req.text === undefined) {
            throw invalid("stamp needs text", "Pass the words to stamp.")
          }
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
          // `link add FILE --page N --box x,y,w,h --uri URL`
          command.push("add")
          if (req.page === undefined) {
            throw invalid("link needs a page", "Pass the 1-based page the link sits on.")
          }
          if (req.box === undefined) {
            throw invalid("link needs a box", "Pass the clickable area as x,y,w,h.")
          }
          flags.push(`--page=${req.page}`, `--box=${req.box}`)
          if (req.uri !== undefined) flags.push(`--uri=${req.uri}`)
          if (req.gotoPage !== undefined) flags.push(`--goto-page=${req.gotoPage}`)
          if (req.dest !== undefined) flags.push(`--dest=${req.dest}`)
          break
        }
        case "metadata": {
          // `metadata set FILE -o PATH --title ...`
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
          ].filter((s): s is string => s !== undefined)
          if (slots.length === 0) {
            throw invalid(
              "header_footer needs text for at least one slot",
              "Pass topLeft, topCenter, topRight, bottomLeft, bottomCenter or bottomRight.",
            )
          }
          flags.push(...slots, ...pageFlags(req.pages))
          if (req.date !== undefined) flags.push(`--date=${req.date}`)
          if (req.size !== undefined) flags.push(`--size=${req.size}`)
          if (req.margin !== undefined) flags.push(`--margin=${req.margin}`)
          if (req.opacity !== undefined) flags.push(`--opacity=${req.opacity}`)
          if (req.skipFirst === true) flags.push("--skip-first")
          break
        }
        default: {
          throw invalid(`"${String(req.op)}" is not an annotation this plugin runs`, "Use annotate, stamp, number, link, metadata or header_footer.")
        }
      }
      return runner.runJson({ command, flags, positionals: [file], cwd: workspace.directory, signal })
    },

    async form(workspace: Workspace, req: FormRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const file = readPath(workspace, req.file)
      const out = writePath(workspace, req.outPath)
      const flags: string[] = [`-o=${out}`]
      const command: string[] = ["form", req.op]

      if (req.op === "flatten") {
        flags.push(...pageFlags(req.pages))
        if (req.annotations === true) flags.push("--annotations")
      } else {
        if (req.fields === undefined || Object.keys(req.fields).length === 0) {
          throw invalid("form fill needs at least one field value", "Pass fields as a non-empty object.")
        }
        for (const [name, value] of Object.entries(req.fields)) {
          if (!/^[^=\0]+$/u.test(name)) {
            throw invalid(`The field name "${name}" is not usable`, "Pass form field names without = or control characters.")
          }
          flags.push(`--set=${name}=${String(value)}`)
        }
        // A PDF's own document JavaScript never runs: values are set directly, with no calculation or validation.
        flags.push("--no-scripts")
      }
      return runner.runJson({ command, flags, positionals: [file], cwd: workspace.directory, signal })
    },

    async redact(workspace: Workspace, req: RedactRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
      const file = readPath(workspace, req.file)
      const out = writePath(workspace, req.outPath)
      const text = req.text ?? []
      const pattern = req.pattern ?? []
      const regex = req.regex ?? []
      const area = req.area ?? []
      if (text.length === 0 && pattern.length === 0 && regex.length === 0 && area.length === 0) {
        throw invalid(
          "redact needs at least one target",
          "Pass text, pattern, regex or area to say what to remove.",
        )
      }
      const flags: string[] = [`-o=${out}`, ...pageFlags(req.pages)]
      for (const value of text) {
        if (value.trim() === "") throw invalid("A redaction text is empty", "Pass non-empty text.")
        flags.push(`--text=${value}`)
      }
      for (const value of pattern) flags.push(`--pattern=${value}`)
      for (const value of regex) flags.push(`--regex=${value}`)
      for (const value of area) {
        // Upstream takes one page per area: a number, or `last`.
        if (!/^(?:\d+|last):-?\d+(?:\.\d+)?(?:,-?\d+(?:\.\d+)?){3}$/u.test(value.trim())) {
          throw invalid(`The redaction area "${value}" is not PAGE:x,y,w,h`, "Pass the page and its box, for example 1:10,20,100,12.")
        }
        flags.push(`--area=${value.trim()}`)
      }
      return runner.runJson({ command: ["redact"], flags, positionals: [file], cwd: workspace.directory, signal })
    },
  }
}
