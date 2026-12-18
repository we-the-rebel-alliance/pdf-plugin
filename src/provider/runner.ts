/**
 * Safe subprocess execution for `darkline` (`execFile`, zero shell invocation, strict subcommand allowlist, scrubbed
 * environment, deterministic exit-code mapping, and output size / timeout bounds).
 */
import { execFile as execFileCallback } from "node:child_process"
import { existsSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { delimiter, join } from "node:path"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { PdfOptions } from "../options.ts"
import type { BinaryStatus } from "./types.ts"

const ALLOWED_SUBCOMMANDS = new Set([
  "info",
  "outline",
  "links",
  "annotations",
  "forms",
  "layers",
  "attachments",
  "fonts",
  "text",
  "words",
  "ocr",
  "search",
  "find",
  "grep",
  "diff",
  "textdiff",
  "render",
  "split",
  "merge",
  "pages",
  "rotate",
  "crop",
  "resize",
  "compress",
  "repair",
  "images-to-pdf",
  "export",
  "annotate",
  "stamp",
  "number",
  "link",
  "metadata",
  "form",
  "redact",
])

const PRESERVED_ENV_KEYS = ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "LC_CTYPE", "XDG_CACHE_HOME"] as const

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

export function resolveDarklineBinary(
  options: Pick<PdfOptions, "binaryPath">,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  const candidates = [
    options.binaryPath,
    env.PDF_DARKLINE_BIN,
    env.DARKLINE_BIN,
    "/opt/metal/bin/darkline",
    "/usr/local/bin/darkline",
  ]
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim() !== "") {
      const trimmed = candidate.trim()
      if (isExecutable(trimmed)) return trimmed
    }
  }
  return findOnPath("darkline", env.PATH)
}

export function resolveOcrModelsDir(
  options: Pick<PdfOptions, "ocrModelsDir">,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  const home = env.HOME ?? homedir()
  const candidates = [
    options.ocrModelsDir,
    env.READER_OCR_MODELS,
    "/opt/metal/share/darkline/ocr-models",
    "/usr/local/share/darkline/ocr-models",
    join(home, ".cache", "reader-ocr", "models"),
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

function mapFailure(error: unknown): SourceError {
  if (error instanceof SourceError) return error
  const err = error as {
    readonly code?: unknown
    readonly status?: unknown
    readonly stderr?: unknown
    readonly message?: unknown
    readonly killed?: unknown
    readonly signal?: unknown
  }
  if (err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
    return new SourceError({
      code: "TOO_LARGE",
      what: "The darkline output exceeded the plugin maxOutputBytes limit",
      next: "Narrow the page range or raise maxOutputBytes in plugin options.",
    })
  }
  if (err.killed === true && err.signal === "SIGTERM") {
    return new SourceError({
      code: "UNAVAILABLE",
      what: "The darkline PDF command timed out",
      next: "Narrow the page range or increase timeoutMs in plugin options.",
    })
  }
  const stderr = typeof err.stderr === "string" ? err.stderr : ""
  const parsed = parseErrorPayload(stderr)
  const exit = typeof err.code === "number" ? err.code : typeof err.status === "number" ? err.status : undefined
  const detail = parsed?.message ?? (stderr.trim() || (typeof err.message === "string" ? err.message : "darkline failed"))
  const hint = parsed?.hint ?? "Check the PDF path and options, then try again."

  if (parsed?.code === "output_too_large") {
    return new SourceError({ code: "TOO_LARGE", what: detail, next: hint })
  }
  if (exit === 5 || parsed?.code === "encrypted") {
    return new SourceError({
      code: "PERMISSION_DENIED",
      what: detail,
      next: "Provide an unencrypted PDF; inline passwords are not accepted.",
    })
  }
  if (exit === 2 || exit === 4 || parsed?.code === "invalid_argument" || parsed?.code === "outside_root") {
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
    const ocrModelsDir = resolveOcrModelsDir(this.options, this.env)
    if (binaryPath === undefined) {
      return {
        available: false,
        ocrModelsAvailable: ocrModelsDir !== undefined,
        ...(ocrModelsDir === undefined ? {} : { ocrModelsDir }),
        problem: "darkline CLI binary was not found. Install darkline or configure options.binaryPath.",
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
      return {
        available: true,
        binaryPath,
        version: result.stdout.trim(),
        ocrModelsAvailable: ocrModelsDir !== undefined,
        ...(ocrModelsDir === undefined ? {} : { ocrModelsDir }),
      }
    } catch (error) {
      return {
        available: false,
        binaryPath,
        ocrModelsAvailable: ocrModelsDir !== undefined,
        ...(ocrModelsDir === undefined ? {} : { ocrModelsDir }),
        problem: error instanceof Error ? error.message : String(error),
      }
    }
  }

  async runJson(input: {
    readonly subcommand: string
    readonly flags?: readonly string[] | undefined
    readonly positionals?: readonly string[] | undefined
    readonly cwd: string
    readonly signal?: AbortSignal | undefined
  }): Promise<Record<string, unknown>> {
    if (!ALLOWED_SUBCOMMANDS.has(input.subcommand)) {
      throw new SourceError({
        code: "PERMISSION_DENIED",
        what: `Subcommand "${input.subcommand}" is not permitted by pdf-plugin`,
        next: "Use a supported workspace PDF command.",
      })
    }
    const binaryPath = resolveDarklineBinary(this.options, this.env)
    if (binaryPath === undefined) {
      throw new SourceError({
        code: "UNAVAILABLE",
        what: "The darkline PDF binary is not installed or could not be found",
        next: "Install darkline on PATH (or /opt/metal/bin/darkline) or set options.binaryPath.",
      })
    }
    const ocrModelsDir = resolveOcrModelsDir(this.options, this.env)
    const argv: string[] = [
      input.subcommand,
      "--json",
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
      return parseDarklineJson(stdout)
    } catch (error) {
      throw mapFailure(error)
    }
  }
}
