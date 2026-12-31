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
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import pin from "../../manifest/darkline.json" with { type: "json" }
import type { PdfOptions } from "../options.ts"
import { MAX_STAGED_BYTES } from "../validation.ts"
import type { BinaryStatus, OcrModelGroup, OcrModelStatus } from "./types.ts"

/** The upstream commands this plugin may run, with every flag each one takes that the provider can send. */
const COMMANDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  info: ["--no-analysis", "--no-structure", "--sizes", "--colors", "--standards"],
  outline: [],
  annotations: [],
  forms: [],
  layers: [],
  attachments: [],
  fonts: [],
  standards: [],
  watermarks: ["--remove", "-o"],
  hidden: [],
  signatures: [],
  links: [],
  scripts: [],
  images: [],
  models: [],
  blocks: [],
  "scale show": ["--pages"],
  takeoff: [],
  text: ["--pages", "--format", "--layout", "--ocr", "--lang", "--fast", "--dpi"],
  words: ["--pages", "--ocr", "--lang", "--fast", "--dpi"],
  search: ["--pages", "--regex", "--ocr"],
  find: ["--pages", "--pattern", "--regex", "--detail", "--max"],
  grep: ["--pages", "--fixed-strings"],
  diff: ["--pages", "--pages-b", "--dpi", "--threshold", "--min-pixels", "--schema", "--ignore-case", "--ignore-punctuation", "--no-graphics", "--no-forms", "--annotations", "--anchors"],
  textdiff: ["--pages", "--pages-b", "--context", "--exact", "--ignore-case"],
  render: ["-o", "--sheet", "--pages", "--format", "--dpi", "--scale", "--width", "--height", "--thumbnail", "--region", "--quality", "--dark-pages", "--background", "--columns", "--no-annotations"],
  split: ["--every", "--at", "--ranges", "-o", "--outline"],
  merge: ["-o", "--outline"],
  overlay: ["-o"],
  "replace-pages": ["-o", "--match"],
  "edit-table": ["-o", "--page", "--table", "--cell", "--text"],
  "measure add": ["-o", "--kind", "--page", "--points", "--unit"],
  pages: ["--pages", "--delete", "--reverse", "--rotate", "--outline", "-o"],
  rotate: ["--degrees", "--absolute", "--pages", "-o"],
  crop: ["--box", "--pages", "-o"],
  resize: ["--size", "--center", "--pages", "-o"],
  compress: ["--images", "--max-dpi", "--quality", "--linearize", "-o"],
  repair: ["--check", "-o"],
  "images-to-pdf": ["-o", "--page-size", "--margin", "--landscape"],
  nup: ["--per-sheet", "--sheet", "--landscape", "--order", "--gutter", "--margin", "--no-auto-rotate", "--pages", "-o"],
  booklet: ["--sheet", "--rtl", "--gutter", "--margin", "--pages", "-o"],
  margins: ["--top", "--right", "--bottom", "--left", "--all", "--centre", "--pages", "-o"],
  "header-footer": ["--top-left", "--top-center", "--top-right", "--bottom-left", "--bottom-center", "--bottom-right", "--date", "--size", "--margin", "--opacity", "--skip-first", "--pages", "-o"],
  greyscale: ["--no-markup", "--pages", "-o"],
  pdfa: ["--check", "-o"],
  "accessibility-repair": ["--title", "--lang", "--alt", "--decorative", "--no-auto", "-o"],
  export: ["--to", "-o", "--images", "--images-dir", "--page-markers", "--front-matter", "--text-mode", "--page-breaks", "--keep-furniture", "--tables", "--sheets", "--pages", "--ocr", "--lang", "--fast", "--dpi"],
  "annotate add": ["--page", "--type", "--box", "--text", "--color", "--fill", "--opacity", "--size", "--author", "--subject", "-o"],
  stamp: ["--text", "--diagonal", "--position", "--size", "--color", "--opacity", "--rotate", "--under", "--pages", "-o"],
  number: ["--format", "--start", "--bates", "--digits", "--position", "--size", "--color", "--opacity", "--pages", "-o"],
  "link add": ["--page", "--box", "--uri", "--goto-page", "--dest", "-o"],
  "metadata set": ["--title", "--author", "--subject", "--keywords", "-o"],
  "form fill": ["-o", "--set", "--no-scripts"],
  "form flatten": ["-o", "--pages", "--annotations"],
  redact: ["--text", "--pattern", "--regex", "--area", "--id", "--pages", "--fill", "--allow-incomplete", "--remove-hidden", "-o"],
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
function ocrModelGroup(id: string): OcrModelGroup {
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

interface ExecResult {
  readonly stdout: string
  readonly stderr: string
}

type ExecFn = (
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
    const child = execFileCallback(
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
          // An aborted child is reported before it has ended; wait, so nothing writes while the work folder is removed.
          if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) child.once("exit", () => reject(enriched))
          else reject(enriched)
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

interface ParsedError {
  readonly code: string
  readonly message: string
  readonly hint?: string | undefined
  readonly file?: string | undefined
}

function parseErrorPayload(stderr: string): ParsedError | undefined {
  for (const line of stderr.split(/\r?\n/u).reverse()) {
    const trimmed = line.trim()
    if (!trimmed.startsWith("{")) continue
    try {
      const parsed = JSON.parse(trimmed) as {
        readonly schema?: unknown
        readonly error?: { readonly code?: unknown; readonly message?: unknown; readonly hint?: unknown; readonly file?: unknown }
      }
      if (parsed.schema !== "reader.error/1" || typeof parsed.error !== "object" || parsed.error === null) continue
      if (typeof parsed.error.code !== "string" || parsed.error.code === "" || typeof parsed.error.message !== "string") continue
      if (parsed.error.hint !== undefined && typeof parsed.error.hint !== "string") continue
      if (parsed.error.file !== undefined && typeof parsed.error.file !== "string") continue
      return {
        code: parsed.error.code,
        message: parsed.error.message,
        ...(typeof parsed.error.hint === "string" ? { hint: parsed.error.hint } : {}),
        ...(typeof parsed.error.file === "string" ? { file: parsed.error.file } : {}),
      }
    } catch {
      // Try earlier lines.
    }
  }
  return undefined
}

function safeErrorFile(file: string, cwd: string): string | undefined {
  try {
    const absolute = resolve(cwd, file)
    const rel = relative(cwd, absolute)
    if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return undefined
    return rel.split(sep).join("/")
  } catch {
    return undefined
  }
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

function mapFailure(error: unknown, cwd: string): SourceError {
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
  const detail = parsed?.message ?? (err.code !== undefined ? `darkline exited with status ${err.code}` : "darkline failed without a structured error")
  const safeFile = parsed?.file === undefined ? undefined : safeErrorFile(parsed.file, cwd)
  const what = parsed === undefined
    ? detail
    : `darkline reported ${parsed.code}: ${detail}${safeFile === undefined ? "" : ` (${safeFile})`}`
  const hint = parsed?.hint ?? "Check the PDF path and options, then try again."
  const upstream = parsed?.code

  if (upstream === "output_too_large") {
    return new SourceError({ code: "TOO_LARGE", what, next: hint })
  }
  if (err.code === 5 || upstream === "encrypted") {
    return new SourceError({
      code: "PERMISSION_DENIED",
      what,
      next: parsed?.hint ?? "Provide an unencrypted PDF; inline passwords are not accepted.",
    })
  }
  if (
    err.code === 2 ||
    err.code === 4 ||
    upstream === "invalid_argument" ||
    upstream === "page_out_of_range" ||
    upstream === "would_overwrite_input" ||
    upstream === "outside_root" ||
    upstream === "invalid_pdf" ||
    upstream === "truncated"
  ) {
    return new SourceError({ code: "INPUT_INVALID", what, next: hint })
  }
  return new SourceError({ code: "UNAVAILABLE", what, next: hint })
}

function malformedResponse(what: string): SourceError {
  return new SourceError({
    code: "UNAVAILABLE",
    what,
    next: "Check the darkline binary version and try again.",
  })
}

function plainJsonObject(text: string, what: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    throw malformedResponse(`darkline returned malformed JSON output (${what})`)
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw malformedResponse(`darkline returned a non-object JSON response (${what})`)
  }
  const object = parsed as Record<string, unknown>
  if (Object.keys(object).length === 0) {
    throw malformedResponse(`darkline returned an empty JSON object (${what})`)
  }
  return object
}

/** Parse one JSON object or strict NDJSON object records emitted by `darkline --json`. */
export function parseDarklineJson(
  stdout: string,
  options: { readonly stream?: boolean | undefined; readonly allowEmpty?: boolean | undefined; readonly allowEmptyObject?: boolean | undefined } = {},
): Record<string, unknown> {
  const trimmed = stdout.trim()
  if (trimmed === "") {
    if (options.allowEmpty === true) return options.stream === true ? { records: [] } : {}
    throw malformedResponse("darkline returned no JSON output")
  }
  if (options.stream === true) {
    const lines = trimmed.split(/\r?\n/u)
    if (lines.some((line) => line.trim() === "")) throw malformedResponse("darkline returned a blank NDJSON line")
    const records = lines.map((line) => plainJsonObject(line.trim(), "NDJSON line"))
    return { records }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed) as unknown
  } catch {
    throw malformedResponse("darkline returned malformed JSON output")
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw malformedResponse("darkline returned a non-object JSON response")
  }
  const object = parsed as Record<string, unknown>
  if (Object.keys(object).length === 0 && options.allowEmptyObject !== true) {
    throw malformedResponse("darkline returned an empty JSON object")
  }
  return object
}

const STREAM_COMMANDS = new Set(["text", "words", "grep", "hidden"])

const SCHEMA_BY_COMMAND: Readonly<Record<string, string>> = Object.freeze({
  info: "reader.info/1",
  outline: "reader.outline/1",
  annotations: "reader.annotations/1",
  forms: "reader.forms/1",
  layers: "reader.layers/1",
  attachments: "reader.attachments/1",
  fonts: "reader.fonts/1",
  standards: "reader.standards/1",
  watermarks: "reader.watermarks/1",
  hidden: "reader.hidden/1",
  signatures: "reader.signatures/1",
  links: "reader.links/1",
  scripts: "reader.scripts/1",
  images: "reader.images/1",
  models: "reader.models/1",
  blocks: "reader.blocks/1",
  "scale show": "reader.scale/1",
  takeoff: "reader.takeoff/1",
  text: "reader.text/1",
  words: "reader.words/1",
  search: "reader.search/1",
  find: "reader.find/1",
  grep: "reader.grep/1",
  diff: "reader.diff/2",
  textdiff: "reader.textdiff/1",
  render: "reader.render/1",
  split: "reader.write/1",
  merge: "reader.write/1",
  overlay: "reader.overlay/1",
  "replace-pages": "reader.replace-pages/1",
  "edit-table": "reader.write/1",
  "measure add": "reader.write/1",
  pages: "reader.write/1",
  rotate: "reader.write/1",
  crop: "reader.write/1",
  resize: "reader.write/1",
  compress: "reader.write/1",
  repair: "reader.repair/1",
  "images-to-pdf": "reader.write/1",
  nup: "reader.write/1",
  booklet: "reader.write/1",
  margins: "reader.write/1",
  "header-footer": "reader.write/1",
  greyscale: "reader.write/1",
  pdfa: "reader.write/1",
  "accessibility-repair": "reader.write/1",
  export: "reader.export/1",
  "annotate add": "reader.write/1",
  stamp: "reader.write/1",
  number: "reader.write/1",
  "link add": "reader.write/1",
  "metadata set": "reader.write/1",
  "form fill": "reader.write/1",
  "form flatten": "reader.write/1",
  redact: "reader.write/1",
})

function expectedSchema(key: string, flags: readonly string[]): string {
  if (key === "watermarks") return flags.some((flag) => flag === "--remove" || flag.startsWith("--remove=")) ? "reader.write/1" : "reader.watermarks/1"
  if (key === "pdfa" && flags.includes("--check")) return "reader.pdfa/1"
  if (key === "diff" && flags.includes("--schema=1")) return "reader.diff/1"
  return SCHEMA_BY_COMMAND[key] ?? ""
}

function assertCommandAnswer(key: string, answer: Record<string, unknown>): void {
  if (Object.keys(answer).length === 0) throw malformedResponse(`darkline returned an empty response for ${key}`)
  if ("records" in answer) throw malformedResponse(`darkline returned unexpected NDJSON records for ${key}`)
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

  /** The staged file and time bounds, separate from stdout `maxOutputBytes`. */
  limits(): { readonly maxStagedBytes: number; readonly timeoutMs: number } {
    return { maxStagedBytes: MAX_STAGED_BYTES, timeoutMs: this.options.timeoutMs }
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
    } catch {
      return {
        available: false,
        binaryPath,
        ocr,
        problem: "The darkline binary could not report its version; check the binary path and its execution permissions.",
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
    const key = input.command.join(" ")
    const first = input.command[0] ?? ""
    const flags = input.flags ?? []
    const stream = STREAM_COMMANDS.has(first)
    const parsed = parseDarklineJson(await this.run(input), {
      stream,
      allowEmpty: first === "grep" && (input.acceptExit ?? []).includes(1),
    })
    const expected = expectedSchema(key, flags)
    if (stream) {
      const records = parsed.records
      if (!Array.isArray(records) || records.some((record) => typeof record !== "object" || record === null || Array.isArray(record))) {
        throw malformedResponse(`darkline returned malformed stream records for ${key}`)
      }
      for (const record of records as readonly Record<string, unknown>[]) {
        if (record.schema !== expected) throw malformedResponse(`darkline returned an unexpected schema for ${key}`)
        if (first === "text" && (typeof record.page !== "number" || typeof record.text !== "string")) {
          throw malformedResponse(`darkline returned malformed text records for ${key}`)
        }
        if (first === "words" && (typeof record.page !== "number" || !Array.isArray(record.words))) {
          throw malformedResponse(`darkline returned malformed word records for ${key}`)
        }
        if (first === "hidden" && (!Number.isSafeInteger(record.page) || Number(record.page) < 1 || !Array.isArray(record.lines))) {
          throw malformedResponse("darkline returned malformed hidden text records")
        }
        if (first === "grep" && (typeof record.file !== "string" || (record.page === undefined && typeof record.count !== "number"))) {
          throw malformedResponse(`darkline returned malformed grep records for ${key}`)
        }
      }
      return { schema: expected, records }
    }
    if (expected === "") throw malformedResponse(`No expected response schema is known for ${key}`)
    if (parsed.schema !== expected) throw malformedResponse(`darkline returned an unexpected schema for ${key}`)
    assertCommandAnswer(key, parsed)
    return parsed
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
      throw mapFailure(error, input.cwd)
    }
  }
}
