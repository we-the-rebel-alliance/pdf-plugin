/**
 * Safe subprocess execution for `darkline`: `execFile` with zero shell invocation, a strict command and flag
 * allowlist taken from the pinned upstream clap definitions, a scrubbed environment, and output size and timeout
 * bounds.
 *
 * Every accepted command and flag is named here, so a provider bug cannot smuggle an unlisted upstream option
 * (`scan`, `mcp`, a password file, a write outside the workspace) into a child process. A flag outside a command's
 * list is refused with `INPUT_INVALID` before anything runs.
 */
import { execFile as execFileCallback } from "node:child_process"
import { existsSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { delimiter, dirname, join } from "node:path"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import pin from "../../manifest/darkline.json" with { type: "json" }
import type { PdfOptions } from "../options.ts"
import type { BinaryStatus, OcrModelGroup, OcrModelStatus } from "./types.ts"

/** The upstream commands this plugin may run, with every flag each one takes that the provider can reach. */
const COMMANDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  info: ["--pages", "--no-analysis", "--no-structure", "--sizes", "--colors", "--standards"],
  outline: ["--flat"],
  links: ["--pages", "--no-text"],
  annotations: ["--pages", "--type", "--no-raw", "--markup-only", "--decode"],
  forms: ["--pages", "-p", "--filled"],
  layers: [],
  attachments: [],
  fonts: ["--pages"],
  standards: [],
  watermarks: ["--remove", "-o", "--output"],
  text: ["--pages", "--format", "-f", "--layout", "--detail", "--ocr", "--lang", "--fast", "--dpi"],
  words: ["--pages", "--ocr", "--lang", "--fast", "--dpi"],
  ocr: ["--pages", "--force", "--lang", "--fast", "--dpi"],
  search: ["--pages", "--regex", "-e", "--case-sensitive", "-s", "--whole-word", "-w", "--ignore-diacritics", "--context", "--max-hits", "--ocr", "--lang", "--fast", "--dpi"],
  find: ["--pages", "--pattern", "--regex", "-e", "--case-sensitive", "-s", "--whole-word", "-w", "--ignore-diacritics", "--detail", "--max"],
  grep: ["--pages", "-F", "--fixed-strings", "-i", "--ignore-case", "-w", "--word", "-c", "--count", "-l", "--files-with-matches", "-m", "--max-count"],
  diff: ["--pages", "--pages-b", "--dpi", "--threshold", "--min-pixels", "-o", "--schema"],
  textdiff: ["--pages", "--pages-b", "-C", "--context", "--exact", "-i", "--ignore-case"],
  render: ["-o", "--output", "--sheet", "--pages", "--format", "--dpi", "--scale", "--thumbnail", "--quality", "--dark-pages", "--background", "--columns"],
  split: ["--every", "--at", "--ranges", "-o", "--output", "--outline", "--dry-run"],
  merge: ["-o", "--output", "--outline", "--no-forms", "--no-attachments", "--dry-run"],
  pages: ["--pages", "--delete", "--reverse", "--rotate", "--rotate-pages", "--insert-blank", "--blank-count", "--size", "--outline", "-o", "--output"],
  rotate: ["-d", "--degrees", "--absolute", "--pages", "-o", "--output"],
  crop: ["--box", "--margins", "--auto", "--padding", "--reset", "--pages", "-o", "--output"],
  resize: ["--size", "--center", "--pages", "-o", "--output"],
  compress: ["--images", "--max-dpi", "--quality", "--target", "--force", "--linearize", "-o", "--output"],
  repair: ["--check", "-o", "--output"],
  "images-to-pdf": ["-o", "--output", "--page-size", "--dpi", "--margin", "--landscape", "--dry-run"],
  nup: ["--per-sheet", "--sheet", "--landscape", "--order", "--gutter", "--margin", "--no-auto-rotate", "--pages", "-o", "--output"],
  booklet: ["--sheet", "--rtl", "--gutter", "--margin", "--pages", "-o", "--output"],
  margins: ["--top", "--right", "--bottom", "--left", "--all", "--centre", "--pages", "-o", "--output"],
  "header-footer": ["--top-left", "--top-center", "--top-right", "--bottom-left", "--bottom-center", "--bottom-right", "--date", "--size", "--margin", "--opacity", "--skip-first", "--pages", "-o", "--output"],
  greyscale: ["--no-markup", "--pages", "-o", "--output"],
  pdfa: ["--check", "-o", "--output"],
  "accessibility-repair": ["--title", "--lang", "--alt", "--decorative", "--no-auto", "-o", "--output"],
  export: ["--to", "-o", "--output", "--images", "--images-dir", "--page-markers", "--front-matter", "--text-mode", "--page-breaks", "--keep-furniture", "--tables", "--sheets", "--pages", "--ocr", "--lang", "--fast", "--dpi"],
  "annotate add": ["--page", "-p", "--type", "--box", "--text", "--color", "--fill", "--opacity", "--width", "--dash", "--size", "--align", "--author", "--subject", "--date", "--layer", "-o", "--output"],
  stamp: ["--text", "-t", "--diagonal", "--annotation", "--position", "--size", "--font", "--color", "--opacity", "--rotate", "--margin", "--under", "--pages", "-o", "--output"],
  number: ["--format", "--start", "--bates", "--digits", "--position", "--size", "--font", "--color", "--opacity", "--margin", "--under", "--pages", "-o", "--output"],
  "link add": ["--page", "-p", "--box", "--uri", "--goto-page", "--dest", "--fit", "--left", "--top", "--zoom", "--highlight", "--border-width", "--border-color", "--layer", "-o", "--output"],
  "metadata set": ["--title", "--author", "--subject", "--keywords", "--creator", "--producer", "--creation-date", "--modification-date", "--set", "--unset", "--clear", "--strip-xmp", "-o", "--output"],
  "form fill": ["-o", "--output", "--set", "--json-values", "--no-scripts", "--script-date", "--script-seed"],
  "form flatten": ["-o", "--output", "--pages", "-p", "--annotations"],
  redact: ["--text", "--pattern", "--regex", "--area", "--id", "--pages", "--fill", "--allow-incomplete", "--remove-hidden", "-o", "--output"],
})

/**
 * The group each model belongs to, by upstream's own rules (`crates/ocr/src/paddle.rs`, `from_models_dir`).
 *
 * Detection and recognition each have a set upstream takes the first available of, so one model in each group is
 * what OCR needs. Everything else is used when it exists and skipped when it does not.
 */
const MODEL_GROUPS: Readonly<Record<string, OcrModelGroup>> = Object.freeze({
  "PP-OCRv6_small_det": "detection",
  "PP-OCRv5_mobile_det": "detection",
  "PP-OCRv6_small_rec": "recognition",
  "PP-OCRv5_mobile_rec": "recognition",
  "arabic_PP-OCRv5_mobile_rec": "optional",
  "PP-OCRv6_tiny_det": "optional",
  "PP-OCRv6_tiny_rec": "optional",
  "PP-LCNet_x1_0_doc_ori": "optional",
})

/** The group a model belongs to; one this plugin has not seen is optional, so it can never make OCR look broken. */
export function ocrModelGroup(id: string): OcrModelGroup {
  return MODEL_GROUPS[id] ?? "optional"
}

interface PinFile {
  readonly ocrModels?: { readonly variant?: unknown; readonly files?: ReadonlyArray<{ readonly model?: unknown }> }
}

/**
 * The models the pin lists, with the variant an installer places.
 *
 * The import is static, so esbuild inlines the pin into `dist/index.js`: resolving `manifest/darkline.json` at run
 * time worked only from source and pointed outside the package once bundled.
 */
export function pinnedOcrModels(): { readonly variant?: string | undefined; readonly models: readonly string[] } {
  const parsed = pin as PinFile
  const files = parsed.ocrModels?.files ?? []
  const ids = [...new Set(files.map((entry) => entry.model).filter((id): id is string => typeof id === "string" && id !== ""))]
  const variant = typeof parsed.ocrModels?.variant === "string" ? parsed.ocrModels.variant : undefined
  return { ...(variant === undefined ? {} : { variant }), models: ids }
}

/** Whether OCR can run with these models: one detection and one recognition model present, as upstream requires. */
export function ocrReady(models: readonly OcrModelStatus[]): boolean {
  const has = (group: OcrModelGroup) => models.some((model) => model.group === group && model.present)
  return has("detection") && has("recognition")
}

const PRESERVED_ENV_KEYS = ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "LC_CTYPE", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "TZ"] as const

export interface ExecResult {
  readonly stdout: string
  readonly stderr: string
}

export type ExecFn = (
  file: string,
  args: readonly string[],
  options: {
    readonly cwd: string
    readonly env: NodeJS.ProcessEnv
    readonly timeout: number
    readonly maxBuffer: number
    readonly signal?: AbortSignal | undefined
  },
) => Promise<ExecResult>

const defaultExec: ExecFn = (file, args, options) =>
  new Promise((resolve, reject) => {
    execFileCallback(
      file,
      [...args],
      {
        cwd: options.cwd,
        env: options.env,
        timeout: options.timeout,
        maxBuffer: options.maxBuffer,
        signal: options.signal,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        if (error !== null) {
          const enriched = error as Error & { stdout?: string; stderr?: string }
          enriched.stdout = stdout
          enriched.stderr = stderr
          reject(enriched)
          return
        }
        resolve({ stdout, stderr })
      },
    )
  })

function isExecutable(path: string): boolean {
  try {
    const info = statSync(path)
    return info.isFile() && (info.mode & 0o111) !== 0
  } catch {
    return false
  }
}

function findOnPath(name: string, pathEnv: string | undefined): string | undefined {
  if (typeof pathEnv !== "string" || pathEnv === "") return undefined
  for (const dir of pathEnv.split(delimiter)) {
    if (dir === "") continue
    const candidate = join(dir, name)
    if (isExecutable(candidate)) return candidate
  }
  return undefined
}

/** Resolve a directory in the machine's own XDG cache, so no home or vendor path is assumed. */
function xdgCache(env: Readonly<Record<string, string | undefined>>, ...segments: readonly string[]): string {
  const base = env.XDG_CACHE_HOME ?? join(env.HOME ?? homedir(), ".cache")
  return join(base, ...segments)
}

/**
 * The `darkline` binary: the option, then the environment, then the machine's own `PATH`, then the conventional
 * user and system install locations. No vendor-specific prefix is assumed.
 */
export function resolveDarklineBinary(
  options: Pick<PdfOptions, "binaryPath">,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  const home = env.HOME ?? homedir()
  const candidates = [
    options.binaryPath,
    env.PDF_DARKLINE_BIN,
    env.DARKLINE_BIN,
    join(home, ".local", "bin", "darkline"),
    "/usr/local/bin/darkline",
    "/opt/homebrew/bin/darkline",
    "/usr/bin/darkline",
  ]
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim() !== "") {
      const trimmed = candidate.trim()
      if (isExecutable(trimmed)) return trimmed
    }
  }
  return findOnPath("darkline", env.PATH)
}

/**
 * The PP-OCR model directory: the option, then `READER_OCR_MODELS`, then the directory an installer places beside
 * the binary (upstream's own convention), then the machine's XDG cache. The first directory that exists wins.
 */
export function resolveOcrModelsDir(
  options: Pick<PdfOptions, "ocrModelsDir">,
  env: Readonly<Record<string, string | undefined>> = process.env,
  binaryPath?: string | undefined,
): string | undefined {
  const besideBinary = typeof binaryPath === "string" && binaryPath !== ""
    ? [join(dirname(binaryPath), "ocr-models"), join(dirname(dirname(binaryPath)), "ocr-models")]
    : []
  const candidates = [
    options.ocrModelsDir,
    env.READER_OCR_MODELS,
    ...besideBinary,
    join("/usr/local/share/darkline", "ocr-models"),
    join("/usr/share/darkline", "ocr-models"),
    xdgCache(env, "reader-ocr", "models"),
  ]
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim() !== "") {
      const trimmed = candidate.trim()
      try {
        if (existsSync(trimmed) && statSync(trimmed).isDirectory()) return trimmed
      } catch {
        // Skip unreadable candidate directories.
      }
    }
  }
  return undefined
}

/** Every model under `modelsDir`, with its group, as `status` reports it. */
export function ocrModelsIn(modelsDir: string | undefined, models: readonly string[]): readonly OcrModelStatus[] {
  return models.map((id) => {
    const group = ocrModelGroup(id)
    if (modelsDir === undefined) return { id, present: false, group }
    try {
      return { id, present: statSync(join(modelsDir, id, "inference.onnx")).isFile(), group }
    } catch {
      return { id, present: false, group }
    }
  })
}

export function buildChildEnv(
  baseEnv: Readonly<Record<string, string | undefined>>,
  ocrModelsDir?: string,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const key of PRESERVED_ENV_KEYS) {
    const val = baseEnv[key]
    if (typeof val === "string" && val !== "") env[key] = val
  }
  env.READER_LOG = ""
  if (ocrModelsDir !== undefined) env.READER_OCR_MODELS = ocrModelsDir
  return env
}

function parseErrorPayload(stderr: string): { readonly code?: string | undefined; readonly message?: string | undefined; readonly hint?: string | undefined } | undefined {
  for (const line of stderr.split(/\r?\n/u).reverse()) {
    const trimmed = line.trim()
    if (!trimmed.startsWith("{")) continue
    try {
      const parsed = JSON.parse(trimmed) as { readonly error?: { readonly code?: unknown; readonly message?: unknown; readonly hint?: unknown } }
      if (typeof parsed?.error === "object" && parsed.error !== null) {
        return {
          code: typeof parsed.error.code === "string" ? parsed.error.code : undefined,
          message: typeof parsed.error.message === "string" ? parsed.error.message : undefined,
          hint: typeof parsed.error.hint === "string" ? parsed.error.hint : undefined,
        }
      }
    } catch {
      // Try earlier lines.
    }
  }
  return undefined
}

/** The exit status a failed `execFile` reports, and its captured streams. */
function failureOf(error: unknown): {
  readonly code: number | undefined
  readonly stdout: string
  readonly stderr: string
  readonly errno: unknown
  readonly killed: boolean
  readonly signal: unknown
} {
  const err = error as {
    readonly code?: unknown
    readonly status?: unknown
    readonly stdout?: unknown
    readonly stderr?: unknown
    readonly killed?: unknown
    readonly signal?: unknown
  }
  return {
    code: typeof err.code === "number" ? err.code : typeof err.status === "number" ? err.status : undefined,
    stdout: typeof err.stdout === "string" ? err.stdout : "",
    stderr: typeof err.stderr === "string" ? err.stderr : "",
    errno: err.code,
    killed: err.killed === true,
    signal: err.signal,
  }
}

function mapFailure(error: unknown): SourceError {
  if (error instanceof SourceError) return error
  const err = failureOf(error)
  if (err.errno === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
    return new SourceError({
      code: "TOO_LARGE",
      what: "The darkline output exceeded the plugin maxOutputBytes limit",
      next: "Narrow the page range or raise maxOutputBytes in plugin options.",
    })
  }
  if (err.killed && err.signal === "SIGTERM") {
    return new SourceError({
      code: "UNAVAILABLE",
      what: "The darkline PDF command timed out",
      next: "Narrow the page range or increase timeoutMs in plugin options.",
    })
  }
  const parsed = parseErrorPayload(err.stderr)
  const detail = parsed?.message ?? (err.stderr.trim() || (error instanceof Error ? error.message : "darkline failed"))
  const hint = parsed?.hint ?? "Check the PDF path and options, then try again."

  if (parsed?.code === "output_too_large") {
    return new SourceError({ code: "TOO_LARGE", what: detail, next: hint })
  }
  if (err.code === 5 || parsed?.code === "encrypted") {
    return new SourceError({
      code: "PERMISSION_DENIED",
      what: detail,
      next: "Provide an unencrypted PDF; inline passwords are not accepted.",
    })
  }
  if (err.code === 2 || err.code === 4 || parsed?.code === "invalid_argument" || parsed?.code === "outside_root") {
    return new SourceError({ code: "INPUT_INVALID", what: detail, next: hint })
  }
  return new SourceError({ code: "UNAVAILABLE", what: detail, next: hint })
}

/** Parse either one JSON value or NDJSON lines emitted by `darkline --json`. */
export function parseDarklineJson(stdout: string): Record<string, unknown> {
  const trimmed = stdout.trim()
  if (trimmed === "") return {}
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return { items: parsed }
  } catch {
    const lines = trimmed
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line !== "")
    const records: unknown[] = []
    for (const line of lines) {
      try {
        records.push(JSON.parse(line))
      } catch {
        throw new SourceError({
          code: "UNAVAILABLE",
          what: "darkline returned malformed JSON output",
          next: "Check the darkline binary version and try again.",
        })
      }
    }
    return { records }
  }
}

const FLAG = /^(-[A-Za-z]|--[a-z][a-z0-9-]*)(=.*)?$/s

/** Check one command path and its flags against the upstream allowlist, before any child process starts. */
function assertAllowed(command: readonly string[], flags: readonly string[]): string {
  if (command.length === 0 || command.some((part) => !/^[a-z][a-z0-9-]*$/.test(part))) {
    throw new SourceError({
      code: "PERMISSION_DENIED",
      what: `Command "${command.join(" ")}" is not a darkline command this plugin runs`,
      next: "Use a supported workspace PDF command.",
    })
  }
  const key = command.join(" ")
  const allowed = COMMANDS[key]
  if (allowed === undefined) {
    throw new SourceError({
      code: "PERMISSION_DENIED",
      what: `Command "${key}" is not permitted by pdf-plugin`,
      next: "Use a supported workspace PDF command.",
    })
  }
  for (const flag of flags) {
    if (!FLAG.test(flag)) {
      throw new SourceError({ code: "INPUT_INVALID", what: `"${flag}" is not a flag`, next: "Pass options as --name=value." })
    }
    const name = flag.split("=", 1)[0] ?? flag
    if (!allowed.includes(name)) {
      throw new SourceError({
        code: "INPUT_INVALID",
        what: `${key} takes no "${name}" option`,
        next: `Use one of ${allowed.join(", ")}.`,
      })
    }
  }
  return key
}

export class DarklineRunner {
  private readonly options: PdfOptions
  private readonly env: Readonly<Record<string, string | undefined>>
  private readonly exec: ExecFn

  constructor(input: {
    readonly options: PdfOptions
    readonly env?: Readonly<Record<string, string | undefined>> | undefined
    readonly exec?: ExecFn | undefined
  }) {
    this.options = input.options
    this.env = input.env ?? process.env
    this.exec = input.exec ?? defaultExec
  }

  async checkStatus(signal?: AbortSignal): Promise<BinaryStatus> {
    const binaryPath = resolveDarklineBinary(this.options, this.env)
    const pinned = pinnedOcrModels()
    const ocrModelsDir = resolveOcrModelsDir(this.options, this.env, binaryPath)
    const models = ocrModelsIn(ocrModelsDir, pinned.models)
    // `ready` is upstream's own test, one detection and one recognition model. `complete` is every pinned model,
    // which the optional Arabic, orientation and fast models decide.
    const ocr = {
      ...(ocrModelsDir === undefined ? {} : { modelsDir: ocrModelsDir }),
      ...(pinned.variant === undefined ? {} : { variant: pinned.variant }),
      models,
      ready: ocrReady(models),
      complete: ocrModelsDir !== undefined && models.every((model) => model.present),
    }
    if (binaryPath === undefined) {
      return {
        available: false,
        ocr,
        problem: "darkline CLI binary was not found. Install darkline on PATH or configure options.binaryPath.",
      }
    }
    try {
      const result = await this.exec(binaryPath, ["--version"], {
        cwd: process.cwd(),
        env: buildChildEnv(this.env, ocrModelsDir),
        timeout: Math.min(this.options.timeoutMs, 10_000),
        maxBuffer: 65_536,
        signal,
      })
      return { available: true, binaryPath, version: result.stdout.trim(), ocr }
    } catch (error) {
      return {
        available: false,
        binaryPath,
        ocr,
        problem: error instanceof Error ? error.message : String(error),
      }
    }
  }

  async runJson(input: {
    readonly command: readonly string[]
    readonly flags?: readonly string[] | undefined
    readonly positionals?: readonly string[] | undefined
    /** Exit statuses that carry a usable answer, such as grep's 1 for no match. */
    readonly acceptExit?: readonly number[] | undefined
    /**
     * Whether an accepted non-zero exit must have printed an answer.
     *
     * `diff`, `textdiff` and `repair --check` always print their JSON and then exit 1, so empty output there means
     * the run failed. `grep` prints nothing when nothing matched, which is its own answer, so it leaves this false.
     */
    readonly answerRequired?: boolean | undefined
    readonly cwd: string
    readonly signal?: AbortSignal | undefined
  }): Promise<Record<string, unknown>> {
    return parseDarklineJson(await this.run(input))
  }

  /**
   * Run an allowed command and answer its standard output exactly as written.
   *
   * `text --format markdown` is the one command whose answer is prose: upstream overrides `--format` to JSON when
   * `--json` is given (`apps/cli/src/cmd/text.rs`), so asking for JSON there silently returns records instead of
   * Markdown. This path keeps the raw bytes and lets the provider wrap them in a structured answer of its own.
   */
  async runText(input: {
    readonly command: readonly string[]
    readonly flags?: readonly string[] | undefined
    readonly positionals?: readonly string[] | undefined
    readonly cwd: string
    readonly signal?: AbortSignal | undefined
  }): Promise<string> {
    return this.run({ ...input, json: false })
  }

  /** Run an allowed command and answer its standard output, accepting the listed exit statuses as answers. */
  private async run(input: {
    readonly command: readonly string[]
    readonly flags?: readonly string[] | undefined
    readonly positionals?: readonly string[] | undefined
    readonly acceptExit?: readonly number[] | undefined
    readonly answerRequired?: boolean | undefined
    /** Whether to ask for JSON. A Markdown run writes prose, so it is asked without. */
    readonly json?: boolean | undefined
    readonly cwd: string
    readonly signal?: AbortSignal | undefined
  }): Promise<string> {
    assertAllowed(input.command, input.flags ?? [])
    const binaryPath = resolveDarklineBinary(this.options, this.env)
    if (binaryPath === undefined) {
      throw new SourceError({
        code: "UNAVAILABLE",
        what: "The darkline PDF binary is not installed or could not be found",
        next: "Install darkline on PATH, or set options.binaryPath.",
      })
    }
    const ocrModelsDir = resolveOcrModelsDir(this.options, this.env, binaryPath)
    const argv: string[] = [
      ...input.command,
      ...(input.json === false ? [] : ["--json"]),
      "--quiet",
      ...(input.flags ?? []),
    ]
    if ((input.positionals?.length ?? 0) > 0) {
      argv.push("--", ...(input.positionals ?? []))
    }
    try {
      const { stdout } = await this.exec(binaryPath, argv, {
        cwd: input.cwd,
        env: buildChildEnv(this.env, ocrModelsDir),
        timeout: this.options.timeoutMs,
        maxBuffer: this.options.maxOutputBytes,
        signal: input.signal,
      })
      return stdout
    } catch (error) {
      const err = failureOf(error)
      if (err.code !== undefined && (input.acceptExit ?? []).includes(err.code)) {
        // Where a command always prints its answer before a non-zero status, empty output means it failed before it
        // could report, and reading that as an empty answer would hide the failure.
        if (input.answerRequired === true && err.stdout.trim() === "") {
          throw new SourceError({
            code: "UNAVAILABLE",
            what: `darkline exited ${err.code} without printing an answer`,
            next: "Check the PDF files and options, then try again; the darkline binary may be broken.",
          })
        }
        return err.stdout
      }
      throw mapFailure(error)
    }
  }
}
