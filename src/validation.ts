/**
 * Shared request validation and destination planning for previews and commits.
 *
 * Every preview and provider commit calls these functions, so a plan refused before confirmation is refused for the
 * same reason at commit. Outputs are confined without following symbolic links, template expansions are bounded, and
 * existing destinations are frozen by size and SHA-256 for the preview/commit check.
 */
import { createHash } from "node:crypto"
import { closeSync, fstatSync, lstatSync, openSync, readSync, existsSync, readdirSync } from "node:fs"
import { join, posix } from "node:path"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import {
  confineFiguresDir,
  confineOutputDir,
  confineOutputFile,
  confinePath,
  type ConfinedPath,
  type Workspace,
} from "./confine.ts"
import type {
  AnnotateRequest,
  ExportRequest,
  FormRequest,
  PlanReview,
  RedactRequest,
  RenderRequest,
  ReviewedInput,
  ReviewedOverwrite,
  ReviewedSplit,
  TransformRequest,
} from "./provider/types.ts"

export const MAX_PLAN_CHANGES = 20
export const MAX_CHANGE_LENGTH = 500
const MAX_REDACT_TARGETS = 16
const MAX_FORM_FIELDS = 16
const MAX_TEXT_VALUE_LENGTH = 300
export const MAX_OUTPUT_FILES = 5_000
/** Aggregate byte limit for files staged by one write commit (2 GiB), separate from stdout `maxOutputBytes`. */
export const MAX_STAGED_BYTES = 2 * 1024 * 1024 * 1024
const MAX_FILENAME_BYTES = 255
const DEFAULT_RENDER_TEMPLATE = "outputs/pdf/page-{page}.png"
const SIGNATURE_SCAN_CHUNK_BYTES = 1024 * 1024
const SIGNATURE_MARKER = /\/(?:ByteRange\s*\[|(?:Type|FT)\s*\/Sig(?![A-Za-z0-9_]))/u

export function inputInvalid(what: string, next: string): SourceError {
  return new SourceError({ code: "INPUT_INVALID", what, next })
}

export function planInvalid(what: string, next: string): SourceError {
  return new SourceError({ code: "PLAN_INVALID", what, next })
}

/** One output destination resolved against the workspace. */
export interface PlannedOutput {
  readonly relative: string
  readonly absolute: string
  readonly exists: boolean
}

export interface OutputResolution {
  readonly request: RenderRequest | TransformRequest | ExportRequest | AnnotateRequest | FormRequest | RedactRequest
  readonly output: PlannedOutput
  readonly overwrites: readonly PlannedOutput[]
  readonly figuresDir?: ConfinedPath | undefined
}

export interface TemplateResolution {
  /** Normalized workspace-relative template path. */
  readonly template: string
  readonly folder: ConfinedPath
  readonly basenameTemplate: string
  readonly stem: string
  readonly pattern: RegExp
  readonly knownOutputs: readonly PlannedOutput[]
  readonly overwrites: readonly PlannedOutput[]
}

export interface RenderResolution extends OutputResolution {
  readonly file: ConfinedPath
  readonly template: TemplateResolution
  readonly sheet?: PlannedOutput | undefined
}

export interface SplitPartPlan {
  /** 1-based source pages in this part. */
  readonly pages: readonly number[]
  /** Expanded output basename. */
  readonly name: string
  /** Confined final output. */
  readonly output: PlannedOutput
}

export interface SplitPlan {
  readonly pageCount: number
  readonly template: string
  readonly folder: ConfinedPath
  readonly basenameTemplate: string
  readonly stem: string
  readonly parts: readonly SplitPartPlan[]
  readonly outputs: readonly PlannedOutput[]
  readonly overwrites: readonly PlannedOutput[]
}

export interface TransformResolution extends OutputResolution {
  readonly files: readonly ConfinedPath[]
  readonly split?: SplitPlan | undefined
  /** True only on a static split preview before page metadata has been read. */
  readonly splitPending?: boolean | undefined
  readonly checkOnly: boolean
}

export interface ExportResolution extends OutputResolution {
  readonly file: ConfinedPath
  readonly figuresDir?: ConfinedPath | undefined
}

export interface SingleOutputResolution extends OutputResolution {
  readonly file: ConfinedPath
}

const PAGE_TOKEN = /^(?:all|odd|even|last|last-\d+|\d+-last|\d+-\d+|\d+-|-\d+|\d+)$/u

function pageTokensOf(spec: string, what: string): string[] {
  const trimmed = spec.trim()
  if (trimmed === "") return []
  const tokens = trimmed.split(",").map((token) => token.trim().toLowerCase())
  for (const token of tokens) {
    if (token === "" || !PAGE_TOKEN.test(token)) {
      throw inputInvalid(
        `Invalid ${what}`,
        'Use 1-based pages or ranges such as "1-3,5", plus "last", "odd", "even" or "all".',
      )
    }
    const numeric = /^\d+$/u.test(token)
    if (numeric && Number(token) < 1) throw inputInvalid(`Invalid ${what}`, "Page numbers start at 1.")
    if (/^(?:last-\d+|\d+-last|\d+-\d+)$/u.test(token)) {
      const [left, right] = token.split("-")
      if (/\d+/u.test(left ?? "") && Number(left) < 1) throw inputInvalid(`Invalid ${what}`, "Page numbers start at 1.")
      if (/\d+/u.test(right ?? "") && Number(right) < 1) throw inputInvalid(`Invalid ${what}`, "Page numbers start at 1.")
      if (/^\d+$/u.test(left ?? "") && /^\d+$/u.test(right ?? "") && Number(left) > Number(right)) {
        throw inputInvalid(`Invalid ${what}`, "Use an ascending page range such as 1-3.")
      }
    }
    if (/^-\d+$/u.test(token) && Number(token.slice(1)) < 1) throw inputInvalid(`Invalid ${what}`, "Page numbers start at 1.")
  }
  return tokens
}

/** `--pages`, checked against the forms upstream accepts, so no flag or path can ride in on it. */
export function pageFlags(pages: string | undefined): string[] {
  if (pages === undefined) return []
  const trimmed = pages.trim()
  if (trimmed === "") return []
  const tokens = pageTokensOf(trimmed, "page selection")
  return [`--pages=${tokens.join(",")}`]
}

/** Expand one upstream page selection against a known page count, returning 1-based pages. */
function expandPageSelection(spec: string, pageCount: number, dups: boolean, what = "page selection"): number[] {
  if (!Number.isSafeInteger(pageCount) || pageCount < 1) throw inputInvalid("The document has no pages", "Choose a PDF with at least one page.")
  const tokens = pageTokensOf(spec, what)
  const raw = tokens.length === 0 ? ["all"] : tokens
  const out: number[] = []
  const seen = new Set<number>()
  const push = (page: number): void => {
    if (page < 1 || page > pageCount) throw inputInvalid(`Invalid ${what}`, `The document has ${pageCount} pages; use pages 1-${pageCount}.`)
    if (!dups && seen.has(page)) return
    seen.add(page)
    out.push(page)
  }
  for (const token of raw) {
    if (token === "all") {
      for (let page = 1; page <= pageCount; page += 1) push(page)
    } else if (token === "odd") {
      for (let page = 1; page <= pageCount; page += 2) push(page)
    } else if (token === "even") {
      for (let page = 2; page <= pageCount; page += 2) push(page)
    } else if (token === "last") {
      push(pageCount)
    } else if (/^last-\d+$/u.test(token)) {
      push(pageCount - Number(token.slice(5)))
    } else if (/^\d+-last$/u.test(token)) {
      for (let page = Number(token.slice(0, -5)); page <= pageCount; page += 1) push(page)
    } else if (/^\d+-\d+$/u.test(token)) {
      const [left, right] = token.split("-").map(Number)
      for (let page = left ?? 0; page <= (right ?? 0); page += 1) push(page)
    } else if (/^\d+-$/u.test(token)) {
      for (let page = Number(token.slice(0, -1)); page <= pageCount; page += 1) push(page)
    } else if (/^-\d+$/u.test(token)) {
      for (let page = 1; page <= Number(token.slice(1)); page += 1) push(page)
    } else {
      push(Number(token))
    }
  }
  if (out.length === 0) throw inputInvalid(`Invalid ${what}`, "Select at least one page.")
  return out
}

/** Expand only explicit numeric pages/ranges; returns undefined when the page count cannot be known without reading. */
function expandExplicitPages(pages: string | undefined): number[] | undefined {
  pageFlags(pages)
  if (pages === undefined) return undefined
  const tokens = pages.trim().split(",").map((token) => token.trim()).filter((token) => token !== "")
  if (tokens.length === 0) return undefined
  const expanded: number[] = []
  for (const token of tokens) {
    if (/^\d+$/u.test(token)) {
      const page = Number(token)
      if (!Number.isSafeInteger(page) || page < 1) return undefined
      expanded.push(page)
    } else if (/^\d+-\d+$/u.test(token)) {
      const [startText, endText] = token.split("-")
      const start = Number(startText)
      const end = Number(endText)
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) {
        throw inputInvalid(`Invalid page range "${token}"`, "Use an ascending 1-based page range such as 1-3.")
      }
      if (end - start + 1 > MAX_OUTPUT_FILES) {
        throw inputInvalid(
          `Page range "${token}" names ${end - start + 1} outputs, over the ${MAX_OUTPUT_FILES} one write may produce`,
          `Narrow the page range to at most ${MAX_OUTPUT_FILES} pages.`,
        )
      }
      for (let page = start; page <= end; page += 1) expanded.push(page)
    } else {
      return undefined
    }
  }
  if (new Set(expanded).size > MAX_OUTPUT_FILES) {
    throw inputInvalid(
      `The preview names ${new Set(expanded).size} pages, over the ${MAX_OUTPUT_FILES} one write may produce`,
      `Narrow the page selection to at most ${MAX_OUTPUT_FILES} pages.`,
    )
  }
  return expanded
}

/** Validate plan sentences against the contract's 20-item and 500-character preview limits. */
export function planChanges(lines: readonly string[]): string[] {
  if (lines.length > MAX_PLAN_CHANGES) {
    throw inputInvalid(
      `The preview would carry ${lines.length} changes, over the ${MAX_PLAN_CHANGES} the contract allows`,
      `Narrow the request so every change can be reviewed in at most ${MAX_PLAN_CHANGES} lines.`,
    )
  }
  return lines.map((line) => {
    if (typeof line !== "string" || line.trim() === "" || hasControl(line)) {
      throw inputInvalid("A preview change is empty or carries a control character", "Remove control characters from the request.")
    }
    const length = [...line].length
    if (length > MAX_CHANGE_LENGTH) {
      throw inputInvalid(
        `A preview change is ${length} characters, over the ${MAX_CHANGE_LENGTH}-character limit`,
        "Shorten the value or split the request so every reviewed value fits on one change line.",
      )
    }
    return line
  })
}

function hasControl(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code < 32 || code === 127) return true
  }
  return false
}

function displayBytes(name: string): number {
  return Buffer.byteLength(name, "utf8")
}

/** Refuse an unsafe or overlong output filename. */
export function assertSafeFilename(name: string, what: string): void {
  if (
    typeof name !== "string" ||
    name === "" ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("{") ||
    name.includes("}") ||
    hasControl(name)
  ) {
    throw inputInvalid(`${what} "${String(name)}" is not a safe filename`, "Use a plain filename without slashes or control characters.")
  }
  if (displayBytes(name) > MAX_FILENAME_BYTES) {
    throw inputInvalid(
      `${what} is ${displayBytes(name)} bytes, over the ${MAX_FILENAME_BYTES}-byte filename limit`,
      "Use a shorter output filename.",
    )
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function stemOf(relativePath: string): string {
  const name = posix.basename(relativePath)
  const dot = name.lastIndexOf(".")
  return dot > 0 ? name.slice(0, dot) : name
}

function joinRelative(folder: string, name: string): string {
  return folder === "." || folder === "" ? name : `${folder}/${name}`
}

function validateTemplateBasename(
  template: string,
  allowed: ReadonlySet<string>,
  requiredOneOf: readonly string[] | undefined,
  exactlyOneOf: readonly string[] | undefined,
  stem: string,
  what: string,
): { readonly placeholders: readonly string[]; readonly pattern: RegExp } {
  if (hasControl(template)) {
    throw inputInvalid(`${what} carries a control character`, "Use a plain filename template.")
  }
  const counts = new Map<string, number>()
  const stripped = template.replace(/\{([^{}]*)\}/g, (_whole, token: string) => {
    if (!allowed.has(token)) {
      throw inputInvalid(
        `${what} uses unsupported placeholder "{${token}}"`,
        `Use only ${[...allowed].map((item) => `{${item}}`).join(", ")} in the filename.`,
      )
    }
    const count = (counts.get(token) ?? 0) + 1
    if (count > 1) {
      throw inputInvalid(
        `${what} repeats placeholder "{${token}}"`,
        "Use each placeholder once so every output path has one exact expansion.",
      )
    }
    counts.set(token, count)
    return ""
  })
  if (/[{}]/u.test(stripped)) {
    throw inputInvalid(`${what} has a malformed placeholder`, "Close every placeholder with a single brace, such as {page}.")
  }
  const placeholders = [...counts.keys()]
  if (requiredOneOf !== undefined && !requiredOneOf.some((token) => counts.has(token))) {
    throw inputInvalid(
      `${what} needs one of ${requiredOneOf.map((token) => `{${token}}`).join(" or ")}`,
      `Name the output parts with ${requiredOneOf.map((token) => `{${token}}`).join(" or ")}, such as part-{n}.pdf.`,
    )
  }
  if (exactlyOneOf !== undefined) {
    const used = exactlyOneOf.filter((token) => counts.has(token))
    if (used.length !== 1) {
      throw inputInvalid(
        `${what} needs exactly one of ${exactlyOneOf.map((token) => `{${token}}`).join(" or ")}`,
        `Use one count placeholder, such as part-{${exactlyOneOf[0] ?? "n"}}.pdf, so the split parts are unambiguous.`,
      )
    }
  }
  const sample = template
    .replace(/\{page\}/g, "999999999")
    .replace(/\{n\}/g, "999999999")
    .replace(/\{start\}/g, "999999999")
    .replace(/\{stem\}/g, stem)
  assertSafeFilename(sample, what)
  if (template.includes("{stem}")) assertSafeFilename(stem, "The input file stem")
  let source = "^"
  let last = 0
  for (const match of template.matchAll(/\{([^{}]*)\}/g)) {
    source += escapeRegExp(template.slice(last, match.index))
    const token = match[1]
    source += token === "stem" ? escapeRegExp(stem) : "[1-9]\\d*"
    last = (match.index ?? 0) + match[0].length
  }
  source += `${escapeRegExp(template.slice(last))}$`
  return { placeholders, pattern: new RegExp(source) }
}

function expandTemplate(template: string, values: Readonly<Record<string, string>>, what: string): string {
  let expanded = template
  for (const [token, value] of Object.entries(values)) expanded = expanded.split(`{${token}}`).join(value)
  assertSafeFilename(expanded, what)
  return expanded
}

const SPLIT_PLACEHOLDERS = new Set(["n", "start", "end", "stem"])

function validateSplitTemplateBasename(template: string, stem: string, what: string): void {
  if (hasControl(template)) throw inputInvalid(`${what} carries a control character`, "Use a plain filename template.")
  const stripped = template.replace(/\{([^{}]*)\}/gu, (_whole, token: string) => {
    if (!SPLIT_PLACEHOLDERS.has(token)) {
      throw inputInvalid(
        `${what} uses unsupported placeholder "{${token}}"`,
        "Use {n}, {start}, {end} or {stem} in the filename; placeholders are not allowed in the folder.",
      )
    }
    return ""
  })
  if (/[{}]/u.test(stripped)) {
    throw inputInvalid(`${what} has a malformed placeholder`, "Close every placeholder with a single brace, such as {n} or {start}.")
  }
  const sample = template
    .replace(/\{n\}/g, "1")
    .replace(/\{start\}/g, "1")
    .replace(/\{end\}/g, "1")
    .replace(/\{stem\}/g, stem)
  assertSafeFilename(sample, what)
  if (template.includes("{stem}")) assertSafeFilename(stem, "The input file stem")
}

function splitFolderAndName(workspace: Workspace, rawTemplate: string, what: string): { readonly folder: ConfinedPath; readonly basenameTemplate: string; readonly template: string } {
  const trimmed = rawTemplate.trim()
  if (trimmed === "") throw inputInvalid(`${what} is empty`, "Pass a workspace destination template.")
  const slash = trimmed.lastIndexOf("/")
  const folderRaw = slash === -1 ? "." : slash === 0 ? "/" : trimmed.slice(0, slash)
  const basenameTemplate = slash === -1 ? trimmed : trimmed.slice(slash + 1)
  if (/[{}]/u.test(folderRaw) || hasControl(folderRaw)) {
    throw inputInvalid(`${what} puts a placeholder or control character in its folder`, "Put placeholders only in the final filename.")
  }
  const folder = confineOutputDir(workspace, folderRaw)
  return { folder, basenameTemplate, template: joinRelative(folder.relative, basenameTemplate) }
}

function validateSplitSelectors(raw: TransformRequest): void {
  const provided = [raw.every !== undefined, raw.at !== undefined, raw.ranges !== undefined].filter(Boolean).length
  if (provided > 1) {
    throw inputInvalid("split selectors every, at and ranges are mutually exclusive", "Pass only one of every, at or ranges.")
  }
  if (raw.every !== undefined && (!Number.isInteger(raw.every) || raw.every < 0)) {
    throw inputInvalid("every must be a whole number of pages", "Pass zero (treated as one) or a positive whole number.")
  }
  if (raw.at !== undefined) {
    if (typeof raw.at !== "string" || raw.at.trim() === "") throw inputInvalid("Split at pages is empty", "Pass comma-separated page numbers such as 5,10.")
    pageTokensOf(raw.at, "split cut page selection")
  }
  if (raw.ranges !== undefined) {
    if (typeof raw.ranges !== "string" || raw.ranges.trim() === "") throw inputInvalid("Split ranges is empty", "Pass semicolon-separated page ranges such as 1-3;4,6;7-.")
    const segments = raw.ranges.split(";").map((part) => part.trim()).filter((part) => part !== "")
    if (segments.length === 0) throw inputInvalid("Split ranges selects no pages", "Pass at least one page range.")
    for (const segment of segments) pageTokensOf(segment, "split range")
  }
}

function splitPartPages(raw: TransformRequest, pageCount: number): readonly { readonly pages: readonly number[]; readonly start: number; readonly end: number }[] {
  if (!Number.isSafeInteger(pageCount) || pageCount < 1) throw inputInvalid("The document has no pages", "Choose a PDF with at least one page.")
  if (raw.ranges !== undefined) {
    const segments = raw.ranges.split(";").map((part) => part.trim()).filter((part) => part !== "")
    return segments.map((segment) => {
      const pages = expandPageSelection(segment, pageCount, true, "split range")
      const start = pages[0] ?? 1
      const end = pages[pages.length - 1] ?? start
      return { pages, start, end }
    })
  }
  if (raw.at !== undefined) {
    const cuts = [...new Set(expandPageSelection(raw.at, pageCount, false, "split cut pages").filter((page) => page > 1))].sort((left, right) => left - right)
    const bounds = [1, ...cuts, pageCount + 1]
    return bounds.slice(0, -1).map((start, index) => {
      const end = (bounds[index + 1] ?? pageCount + 1) - 1
      const pages: number[] = []
      for (let page = start; page <= end; page += 1) pages.push(page)
      return { pages, start, end }
    })
  }
  const every = Math.max(1, raw.every ?? 1)
  const parts: { readonly pages: readonly number[]; readonly start: number; readonly end: number }[] = []
  for (let start = 1; start <= pageCount; start += every) {
    const end = Math.min(pageCount, start + every - 1)
    const pages: number[] = []
    for (let page = start; page <= end; page += 1) pages.push(page)
    parts.push({ pages, start, end })
  }
  return parts
}

function resolveSplitPlan(workspace: Workspace, raw: TransformRequest, files: readonly ConfinedPath[], stem: string, pageCount: number | undefined): {
  readonly split?: SplitPlan | undefined
  readonly output: PlannedOutput
  readonly request: TransformRequest
} {
  const outTemplate = raw.outPath === undefined ? `${stem}-{n}.pdf` : raw.outPath
  if (typeof outTemplate !== "string") throw inputInvalid("Split output template is empty", "Pass a workspace template such as outputs/part-{n}.pdf.")
  const shape = splitFolderAndName(workspace, outTemplate, "Split output template")
  validateSplitTemplateBasename(shape.basenameTemplate, stem, "Split output template")
  const templateAbsolute = join(shape.folder.absolute, shape.basenameTemplate)
  const request: TransformRequest = { ...raw, files: files.map((file) => file.absolute), outPath: templateAbsolute }
  const templateOutput: PlannedOutput = { relative: shape.template, absolute: templateAbsolute, exists: false }
  if (pageCount === undefined) {
    return { output: templateOutput, request }
  }
  const partPages = splitPartPages(raw, pageCount)
  if (partPages.length === 0) throw inputInvalid("Split produces no parts", "Adjust every, at or ranges so at least one part is written.")
  if (partPages.length > MAX_OUTPUT_FILES) {
    throw inputInvalid(
      `split produces ${partPages.length} parts, over the ${MAX_OUTPUT_FILES} one write may produce`,
      `Narrow the selection or raise the every size so one split produces at most ${MAX_OUTPUT_FILES} parts.`,
    )
  }
  if (partPages.length > 1 && !shape.basenameTemplate.includes("{n}") && !shape.basenameTemplate.includes("{start}")) {
    throw inputInvalid(
      "Split output template needs {n} or {start} when there is more than one part",
      "Include {n} or {start} in the filename template, such as part-{n}.pdf.",
    )
  }
  const width = String(partPages.length).length
  const seen = new Set<string>()
  const parts: SplitPartPlan[] = []
  const outputs: PlannedOutput[] = []
  const overwrites: PlannedOutput[] = []
  for (const [index, part] of partPages.entries()) {
    const name = expandTemplate(shape.basenameTemplate, {
      n: String(index + 1).padStart(width, "0"),
      start: String(part.start),
      end: String(part.end),
      stem,
    }, "Split output template")
    if (seen.has(name)) {
      throw inputInvalid(`Split template expands more than one part to "${name}"`, "Use a template that gives every part its own filename.")
    }
    seen.add(name)
    const output = plannedOutput(workspace, joinRelative(shape.folder.relative, name), files, "Split output")
    parts.push({ pages: part.pages, name, output })
    outputs.push(output)
    if (output.exists) overwrites.push(output)
  }
  const split: SplitPlan = {
    pageCount,
    template: shape.template,
    folder: shape.folder,
    basenameTemplate: shape.basenameTemplate,
    stem,
    parts,
    outputs,
    overwrites,
  }
  return {
    split,
    output: { relative: shape.template, absolute: templateAbsolute, exists: overwrites.length > 0 },
    request,
  }
}

function plannedOutput(workspace: Workspace, relative: string, inputs: readonly ConfinedPath[], what: string): PlannedOutput {
  const confined = confineOutputFile(workspace, relative)
  assertSafeFilename(posix.basename(confined.relative), what)
  if (inputs.some((input) => input.absolute === confined.absolute)) {
    throw inputInvalid(`${what} would overwrite input file "${confined.relative}"`, "Choose an output path different from every input file.")
  }
  return { relative: confined.relative, absolute: confined.absolute, exists: confined.exists }
}

function resolveTemplate(
  workspace: Workspace,
  rawTemplate: string,
  options: {
    readonly inputs: readonly ConfinedPath[]
    readonly allowed: ReadonlySet<string>
    readonly requiredOneOf?: readonly string[] | undefined
    readonly exactlyOneOf?: readonly string[] | undefined
    readonly stem: string
    readonly explicitPages?: readonly number[] | undefined
    readonly what: string
    readonly requirePageForAll?: boolean | undefined
  },
): TemplateResolution {
  const trimmed = rawTemplate.trim()
  if (trimmed === "") throw inputInvalid(`${options.what} is empty`, "Pass a workspace destination path.")
  const slash = trimmed.lastIndexOf("/")
  const folderRaw = slash === -1 ? "." : slash === 0 ? "/" : trimmed.slice(0, slash)
  const basenameTemplate = slash === -1 ? trimmed : trimmed.slice(slash + 1)
  if (/[{}]/u.test(folderRaw) || hasControl(folderRaw)) {
    throw inputInvalid(`${options.what} puts a placeholder or control character in its folder`, "Put placeholders only in the final filename.")
  }
  const folder = confineOutputDir(workspace, folderRaw)
  const { placeholders, pattern } = validateTemplateBasename(
    basenameTemplate,
    options.allowed,
    options.requiredOneOf,
    options.exactlyOneOf,
    options.stem,
    options.what,
  )
  const template = joinRelative(folder.relative, basenameTemplate)
  if (options.requirePageForAll === true && placeholders.length > 0 && !placeholders.includes("page")) {
    const pages = options.explicitPages
    if (pages === undefined || pages.length !== 1) {
      throw inputInvalid(
        `${options.what} has no {page} placeholder, so multiple pages would share one destination`,
        "Include {page} in the filename template, or select one explicit page.",
      )
    }
  }
  const knownOutputs: PlannedOutput[] = []
  const overwrites: PlannedOutput[] = []
  if (placeholders.length === 0) {
    const output = plannedOutput(workspace, joinRelative(folder.relative, basenameTemplate), options.inputs, options.what)
    knownOutputs.push(output)
    if (output.exists) overwrites.push(output)
  } else if (options.explicitPages !== undefined && options.explicitPages.length > 0) {
    if (!placeholders.includes("page") && options.explicitPages.length > 1) {
      throw inputInvalid(
        `${options.what} has no {page} placeholder but the selection names ${options.explicitPages.length} pages`,
        "Include {page} in the filename template so each page has its own destination.",
      )
    }
    const seen = new Set<string>()
    for (const page of options.explicitPages) {
      const name = expandTemplate(basenameTemplate, { page: String(page), stem: options.stem }, options.what)
      if (seen.has(name)) continue
      seen.add(name)
      const output = plannedOutput(workspace, joinRelative(folder.relative, name), options.inputs, options.what)
      knownOutputs.push(output)
      if (output.exists) overwrites.push(output)
    }
  } else {
    if (existsSync(folder.absolute)) {
      for (const entry of readdirSync(folder.absolute, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
        if (!pattern.test(entry.name)) continue
        if (entry.isSymbolicLink()) {
          throw inputInvalid(
            `"${joinRelative(folder.relative, entry.name)}" matches the output template and is a symbolic link`,
            "Remove the link or choose a different output template.",
          )
        }
        const output = plannedOutput(workspace, joinRelative(folder.relative, entry.name), options.inputs, options.what)
        overwrites.push(output)
      }
    }
  }
  if (knownOutputs.length > MAX_OUTPUT_FILES || overwrites.length > MAX_OUTPUT_FILES) {
    throw inputInvalid(
      `${options.what} matches more than ${MAX_OUTPUT_FILES} outputs`,
      `Narrow the page selection or output template to at most ${MAX_OUTPUT_FILES} files.`,
    )
  }
  return {
    template,
    folder,
    basenameTemplate,
    stem: options.stem,
    pattern,
    knownOutputs,
    overwrites,
  }
}

function plannedSingleOutput(
  workspace: Workspace,
  rawOutPath: string,
  inputs: readonly ConfinedPath[],
  what: string,
): PlannedOutput {
  if (typeof rawOutPath !== "string" || rawOutPath.trim() === "") {
    throw inputInvalid(`${what} is empty`, "Pass a workspace output path.")
  }
  const trimmed = rawOutPath.trim()
  if (/[{}]/u.test(posix.basename(trimmed)) || hasControl(posix.basename(trimmed))) {
    throw inputInvalid(`${what} has an unsafe filename`, "Use a plain output filename without braces or control characters.")
  }
  return plannedOutput(workspace, trimmed, inputs, what)
}

export interface FileSnapshot {
  readonly size: number
  readonly sha256: string
  readonly dev: number
  readonly ino: number
  readonly mtimeMs: number
  readonly ctimeMs: number
  readonly mode: number
}

/** Snapshot a regular file through one open descriptor so its identity and bytes belong to the same file. */
export function snapshotFile(path: string): FileSnapshot {
  const before = lstatSync(path)
  if (before.isSymbolicLink() || !before.isFile()) {
    throw inputInvalid(`"${path}" is not a regular file`, "Use a regular file inside the workspace.")
  }
  const fd = openSync(path, "r")
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino) {
      throw inputInvalid(`"${path}" changed while it was being checked`, "Preview again before committing.")
    }
    const hash = createHash("sha256")
    const buffer = Buffer.allocUnsafe(1024 * 1024)
    for (;;) {
      const read = readSync(fd, buffer, 0, buffer.length, null)
      if (read === 0) break
      hash.update(buffer.subarray(0, read))
    }
    const after = fstatSync(fd)
    if (
      after.dev !== stat.dev ||
      after.ino !== stat.ino ||
      after.size !== stat.size ||
      after.mtimeMs !== stat.mtimeMs ||
      after.ctimeMs !== stat.ctimeMs ||
      after.mode !== stat.mode
    ) {
      throw inputInvalid(`"${path}" changed while it was being checked`, "Preview again before committing.")
    }
    return { size: after.size, sha256: hash.digest("hex"), dev: after.dev, ino: after.ino, mtimeMs: after.mtimeMs, ctimeMs: after.ctimeMs, mode: after.mode }
  } finally {
    closeSync(fd)
  }
}

export interface PreciseMetadata {
  readonly size: bigint
  readonly dev: bigint
  readonly ino: bigint
  readonly mtimeNs: bigint
  readonly ctimeNs: bigint
  readonly mode: bigint
}

export interface PreciseFileSnapshot extends PreciseMetadata {
  readonly sha256: string
  readonly legacy: FileSnapshot
}

/** Read precise bigint metadata for a regular file, rejecting symlinks and non-files. */
export function preciseMetadata(path: string): PreciseMetadata {
  const stat = lstatSync(path, { bigint: true })
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw inputInvalid(`"${path}" is not a regular file`, "Use a regular file inside the workspace.")
  }
  return { size: stat.size, dev: stat.dev, ino: stat.ino, mtimeNs: stat.mtimeNs, ctimeNs: stat.ctimeNs, mode: stat.mode }
}

export function preciseMetadataMatches(current: PreciseMetadata, expected: PreciseMetadata): boolean {
  return (
    current.size === expected.size &&
    current.dev === expected.dev &&
    current.ino === expected.ino &&
    current.mtimeNs === expected.mtimeNs &&
    current.ctimeNs === expected.ctimeNs &&
    current.mode === expected.mode
  )
}

/** Snapshot one regular file with precise bigint metadata recorded around its content hash. */
export function preciseSnapshotFile(path: string): PreciseFileSnapshot {
  const before = lstatSync(path, { bigint: true })
  if (before.isSymbolicLink() || !before.isFile()) {
    throw inputInvalid(`"${path}" is not a regular file`, "Use a regular file inside the workspace.")
  }
  const fd = openSync(path, "r")
  try {
    const stat = fstatSync(fd, { bigint: true })
    if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino) {
      throw inputInvalid(`"${path}" changed while it was being checked`, "Preview again before committing.")
    }
    const hash = createHash("sha256")
    const buffer = Buffer.allocUnsafe(1024 * 1024)
    for (;;) {
      const read = readSync(fd, buffer, 0, buffer.length, null)
      if (read === 0) break
      hash.update(buffer.subarray(0, read))
    }
    const after = fstatSync(fd, { bigint: true })
    const afterNumber = fstatSync(fd)
    if (
      after.dev !== stat.dev ||
      after.ino !== stat.ino ||
      after.size !== stat.size ||
      after.mtimeNs !== stat.mtimeNs ||
      after.ctimeNs !== stat.ctimeNs ||
      after.mode !== stat.mode ||
      afterNumber.dev !== Number(stat.dev) ||
      afterNumber.ino !== Number(stat.ino)
    ) {
      throw inputInvalid(`"${path}" changed while it was being checked`, "Preview again before committing.")
    }
    const pathAfter = lstatSync(path, { bigint: true })
    if (pathAfter.isSymbolicLink() || !pathAfter.isFile() || pathAfter.dev !== stat.dev || pathAfter.ino !== stat.ino) {
      throw inputInvalid(`"${path}" changed while it was being checked`, "Preview again before committing.")
    }
    const sha256 = hash.digest("hex")
    return {
      size: after.size,
      dev: after.dev,
      ino: after.ino,
      mtimeNs: after.mtimeNs,
      ctimeNs: after.ctimeNs,
      mode: after.mode,
      sha256,
      legacy: {
        size: afterNumber.size,
        sha256,
        dev: afterNumber.dev,
        ino: afterNumber.ino,
        mtimeMs: afterNumber.mtimeMs,
        ctimeMs: afterNumber.ctimeMs,
        mode: afterNumber.mode,
      },
    }
  } finally {
    closeSync(fd)
  }
}

/** Hash a regular file in bounded chunks for immutable overwrite checks. */
export function hashFile(path: string): { readonly size: number; readonly sha256: string } {
  const snapshot = snapshotFile(path)
  return { size: snapshot.size, sha256: snapshot.sha256 }
}

/**
 * Check whether a PDF file appears to contain a digital signature dictionary or field without running darkline.
 * Reads the whole file in bounded chunks: a later update can leave the signature anywhere in it.
 */
export function pdfMayBeSigned(path: string): boolean {
  let fd: number
  try {
    fd = openSync(path, "r")
  } catch {
    return false
  }
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size === 0) return false
    const buffer = Buffer.allocUnsafe(SIGNATURE_SCAN_CHUNK_BYTES)
    const overlap = 64
    let tail = ""
    let offset = 0
    while (offset < stat.size) {
      const bytesRead = readSync(fd, buffer, 0, buffer.length, offset)
      if (bytesRead === 0) break
      const text = tail + buffer.subarray(0, bytesRead).toString("latin1")
      if (SIGNATURE_MARKER.test(text)) return true
      tail = text.slice(-overlap)
      offset += bytesRead
    }
    return false
  } catch {
    return false
  } finally {
    closeSync(fd)
  }
}

export function snapshotsMatch(left: FileSnapshot, right: FileSnapshot): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.sha256 === right.sha256 &&
    left.mtimeMs === right.mtimeMs &&
    left.ctimeMs === right.ctimeMs &&
    left.mode === right.mode
  )
}

/** Freeze the exact split expectation, including its count, names, source pages and digest. */
function splitReview(split: SplitPlan): ReviewedSplit {
  const parts = split.parts.map((part) => ({
    name: part.name,
    relative: part.output.relative,
    pages: [...part.pages],
  }))
  const canonical = JSON.stringify({
    pageCount: split.pageCount,
    template: split.template,
    folder: split.folder.relative,
    basenameTemplate: split.basenameTemplate,
    stem: split.stem,
    parts,
  })
  return {
    pageCount: split.pageCount,
    template: split.template,
    folder: split.folder.relative,
    basenameTemplate: split.basenameTemplate,
    stem: split.stem,
    parts,
    digest: createHash("sha256").update(canonical).digest("hex"),
  }
}

/** Refuse a split commit when the fresh plan does not exactly match the frozen preview set. */
export function verifySplitReview(review: PlanReview | undefined, split: SplitPlan): void {
  if (review === undefined) return
  if (review.split === undefined) {
    throw planInvalid(
      "The split preview did not freeze its expected outputs",
      "Preview the split again so the exact part count, names and source pages are reviewed before commit.",
    )
  }
  const current = splitReview(split)
  if (review.split.digest !== current.digest || review.split.pageCount !== current.pageCount || review.split.parts.length !== current.parts.length) {
    throw planInvalid(
      "The split expected outputs no longer match the preview",
      "Preview the split again; every expected part name, source page and the part count must match the frozen plan.",
    )
  }
}

/** Freeze every existing destination the preview showed would be overwritten, plus every input file and split set. */
export function reviewFor(outputs: readonly PlannedOutput[], inputs: readonly ConfinedPath[] = [], split?: SplitPlan): PlanReview {
  const overwrites: ReviewedOverwrite[] = []
  const seen = new Set<string>()
  for (const output of outputs) {
    if (!output.exists || seen.has(output.relative)) continue
    seen.add(output.relative)
    try {
      const digest = snapshotFile(output.absolute)
      overwrites.push({
        path: output.relative,
        size: digest.size,
        sha256: digest.sha256,
        dev: digest.dev,
        ino: digest.ino,
        mtimeMs: digest.mtimeMs,
        ctimeMs: digest.ctimeMs,
        mode: digest.mode,
      })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue
      throw error
    }
  }
  const seenInputs = new Set<string>()
  const reviewedInputs: ReviewedInput[] = []
  for (const input of inputs) {
    if (seenInputs.has(input.relative)) continue
    seenInputs.add(input.relative)
    const digest = snapshotFile(input.absolute)
    reviewedInputs.push({
      path: input.relative,
      size: digest.size,
      sha256: digest.sha256,
      dev: digest.dev,
      ino: digest.ino,
      mtimeMs: digest.mtimeMs,
      ctimeMs: digest.ctimeMs,
      mode: digest.mode,
    })
  }
  return {
    overwrites,
    ...(reviewedInputs.length > 0 ? { inputs: reviewedInputs } : {}),
    ...(split === undefined ? {} : { split: splitReview(split) }),
  }
}

/** Refuse a commit when any previewed input changed in content or identity. */
export function verifyReviewedInputs(review: PlanReview | undefined, inputs: readonly ConfinedPath[]): void {
  if (review?.inputs === undefined) return
  for (const input of inputs) {
    const reviewed = review.inputs.find((entry) => entry.path === input.relative)
    if (reviewed === undefined) {
      throw planInvalid(
        `"${input.relative}" was not the input frozen at preview`,
        "Preview again before committing so the exact input files are reviewed.",
      )
    }
    let current: FileSnapshot
    try {
      current = snapshotFile(input.absolute)
    } catch {
      throw planInvalid(
        `"${input.relative}" changed since the preview`,
        "Preview again before committing; the input file is no longer what was reviewed.",
      )
    }
    if (
      current.dev !== reviewed.dev ||
      current.ino !== reviewed.ino ||
      current.size !== reviewed.size ||
      current.sha256 !== reviewed.sha256 ||
      current.mtimeMs !== reviewed.mtimeMs ||
      current.ctimeMs !== reviewed.ctimeMs ||
      current.mode !== reviewed.mode
    ) {
      throw planInvalid(
        `"${input.relative}" changed since the preview`,
        "Preview again before committing; the input file is no longer what was reviewed.",
      )
    }
  }
}

/** Refuse an existing destination that was not reviewed, or whose content or identity changed since the preview. */
export function verifyReview(review: PlanReview | undefined, dest: PlannedOutput): { readonly reviewed: ReviewedOverwrite; readonly snapshot: FileSnapshot } | undefined {
  const reviewed = review?.overwrites.find((entry) => entry.path === dest.relative)
  if (!dest.exists) {
    if (reviewed !== undefined) {
      throw planInvalid(
        `"${dest.relative}" no longer exists as it did at preview`,
        "Preview again before committing; the destination changed since it was reviewed.",
      )
    }
    return undefined
  }
  if (reviewed === undefined) {
    throw planInvalid(
      `"${dest.relative}" exists and overwriting it was not shown in the preview`,
      "Preview again before committing so the overwrite is reviewed.",
    )
  }
  let current: FileSnapshot
  try {
    current = snapshotFile(dest.absolute)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw planInvalid(
        `"${dest.relative}" changed since the preview`,
        "Preview again before committing; the existing destination is no longer what was reviewed.",
      )
    }
    throw error
  }
  if (
    current.dev !== reviewed.dev ||
    current.ino !== reviewed.ino ||
    current.size !== reviewed.size ||
    current.sha256 !== reviewed.sha256 ||
    current.mtimeMs !== reviewed.mtimeMs ||
    current.ctimeMs !== reviewed.ctimeMs ||
    current.mode !== reviewed.mode
  ) {
    throw planInvalid(
      `"${dest.relative}" changed since the preview`,
      "Preview again before committing; the existing destination is no longer what was reviewed.",
    )
  }
  return { reviewed, snapshot: current }
}

function validateBox(box: string, what: string): void {
  if (!/^\s*-?\d+(?:\.\d+)?(?:,-?\d+(?:\.\d+)?){3}\s*$/u.test(box)) {
    throw inputInvalid(`${what} "${box}" is not x,y,w,h`, "Pass four comma-separated numbers, such as 72,96,200,20.")
  }
}

function boundedText(value: unknown, what: string, max = MAX_TEXT_VALUE_LENGTH): string {
  if (typeof value !== "string" || value.trim() === "") throw inputInvalid(`${what} must be non-empty text`, `Pass the ${what}.`)
  if (hasControl(value)) throw inputInvalid(`${what} carries a control character`, "Pass one line of plain text.")
  if ([...value].length > max) {
    throw inputInvalid(`${what} is over the ${max}-character preview limit`, `Shorten the ${what} to at most ${max} characters.`)
  }
  return value
}

export function resolveRenderRequest(workspace: Workspace, raw: RenderRequest): RenderResolution {
  const file = confinePath(workspace, raw.file, "read")
  const normalizedFormat = raw.format === "jpg" ? "jpeg" : raw.format
  if (normalizedFormat !== undefined && normalizedFormat !== "png" && normalizedFormat !== "jpeg" && normalizedFormat !== "webp") {
    throw inputInvalid("Unsupported image format", "Use png, jpeg, jpg or webp.")
  }
  const named = typeof raw.output === "string" && raw.output.trim() !== "" ? raw.output.trim() : DEFAULT_RENDER_TEMPLATE
  pageFlags(raw.pages)
  if (raw.dpi !== undefined && (!Number.isFinite(raw.dpi) || raw.dpi < 36 || raw.dpi > 600)) throw inputInvalid("dpi is outside 36-600", "Pass a number between 36 and 600.")
  if (raw.scale !== undefined && (!Number.isFinite(raw.scale) || raw.scale < 0.1 || raw.scale > 8)) throw inputInvalid("scale is outside 0.1-8", "Pass a number between 0.1 and 8.")
  if (raw.thumbnail !== undefined && (!Number.isInteger(raw.thumbnail) || raw.thumbnail < 16 || raw.thumbnail > 4096)) throw inputInvalid("thumbnail is outside 16-4096", "Pass a whole number between 16 and 4096.")
  if (raw.width !== undefined && (!Number.isInteger(raw.width) || raw.width < 1 || raw.width > 100_000)) throw inputInvalid("width must be a positive whole number", "Pass a positive pixel width.")
  if (raw.height !== undefined && (!Number.isInteger(raw.height) || raw.height < 1 || raw.height > 100_000)) throw inputInvalid("height must be a positive whole number", "Pass a positive pixel height.")
  if (raw.scale !== undefined && (raw.dpi !== undefined || raw.width !== undefined || raw.height !== undefined || raw.thumbnail !== undefined)) {
    throw inputInvalid("scale conflicts with dpi, width, height and thumbnail", "Use scale alone, or one of dpi, width, height or thumbnail.")
  }
  if (raw.dpi !== undefined && (raw.width !== undefined || raw.height !== undefined || raw.thumbnail !== undefined)) {
    throw inputInvalid("dpi conflicts with width, height and thumbnail", "Choose one sizing control at a time.")
  }
  if (raw.width !== undefined && raw.height !== undefined) throw inputInvalid("width conflicts with height", "Pass width or height, letting the other follow the aspect ratio.")
  if ((raw.width !== undefined || raw.height !== undefined) && raw.thumbnail !== undefined) {
    throw inputInvalid("width and height conflict with thumbnail", "Choose thumbnail, or width/height.")
  }
  if (raw.region !== undefined) {
    if (typeof raw.region !== "string" || !/^\s*-?\d+(?:\.\d+)?(?:,-?\d+(?:\.\d+)?){3}\s*$/u.test(raw.region)) {
      throw inputInvalid("region is not x,y,w,h", "Pass four comma-separated numbers, such as 0,0,612,792.")
    }
    const [x, y, width, height] = raw.region.split(",").map((value) => Number(value.trim()))
    if (![x, y, width, height].every((value) => value !== undefined && Number.isFinite(value)) || (x ?? -1) < 0 || (y ?? -1) < 0 || (width ?? 0) <= 0 || (height ?? 0) <= 0) {
      throw inputInvalid("region needs non-negative x,y and positive width,height", "Pass x,y,w,h in points from the displayed top-left.")
    }
  }
  if (raw.quality !== undefined && (!Number.isInteger(raw.quality) || raw.quality < 1 || raw.quality > 100)) throw inputInvalid("quality is outside 1-100", "Pass a whole number between 1 and 100.")
  if (raw.columns !== undefined && (!Number.isInteger(raw.columns) || raw.columns < 1 || raw.columns > 64)) throw inputInvalid("columns is outside 1-64", "Pass a whole number between 1 and 64.")
  const explicitPages = expandExplicitPages(raw.pages)
  const template = resolveTemplate(workspace, named, {
    inputs: [file],
    allowed: new Set(["page", "stem"]),
    stem: stemOf(file.relative),
    explicitPages,
    what: "Render output template",
    requirePageForAll: true,
  })
  if (explicitPages !== undefined && explicitPages.length > 1 && !template.basenameTemplate.includes("{page}")) {
    throw inputInvalid(
      `Render output ${JSON.stringify(template.basenameTemplate)} has no {page} placeholder but the selection names ${explicitPages.length} pages`,
      "Include {page} in the output template so each page has its own destination.",
    )
  }
  let sheet: PlannedOutput | undefined
  if (raw.sheet !== undefined) {
    sheet = plannedSingleOutput(workspace, raw.sheet, [file], "Contact sheet")
    if (sheet.relative === template.template || (posix.dirname(sheet.relative) === template.folder.relative && template.pattern.test(posix.basename(sheet.relative)))) {
      throw inputInvalid("The contact sheet path collides with the page output template", "Choose a different sheet path or output template.")
    }
  }
  const overwrites = [...template.overwrites, ...(sheet?.exists === true ? [sheet] : [])]
  const request: RenderRequest = {
    ...raw,
    file: file.absolute,
    output: template.template,
    ...(normalizedFormat === undefined ? { format: undefined } : { format: normalizedFormat }),
    ...(sheet === undefined ? {} : { sheet: sheet.absolute }),
  }
  return {
    request,
    file,
    template,
    ...(sheet === undefined ? {} : { sheet }),
    output: { relative: template.folder.relative, absolute: template.folder.absolute, exists: true },
    overwrites,
  }
}

function validBcp47(tag: string): boolean {
  if (tag === "" || !/^[\x20-\x7e]+$/u.test(tag)) return false
  const parts = tag.split("-")
  const primary = parts[0] ?? ""
  if (primary.length < 2 || primary.length > 3 || !/^[A-Za-z]+$/u.test(primary)) return false
  for (const part of parts.slice(1)) {
    if (part.length < 1 || part.length > 8 || !/^[A-Za-z0-9]+$/u.test(part)) return false
  }
  return true
}

function positiveDecimalInt(text: string): boolean {
  if (!/^\d+$/u.test(text)) return false
  const value = Number(text)
  return Number.isSafeInteger(value) && value >= 1
}

function parseAccessibilityLocator(locator: string): { readonly page: number; readonly index: number } | undefined {
  const colon = locator.indexOf(":")
  if (colon === -1) return undefined
  const pageText = locator.slice(0, colon).trim()
  const indexText = locator.slice(colon + 1)
  if (indexText.includes(":")) return undefined
  const trimmedIndex = indexText.trim()
  if (!positiveDecimalInt(pageText) || !positiveDecimalInt(trimmedIndex)) return undefined
  return { page: Number(pageText), index: Number(trimmedIndex) }
}

export function resolveTransformRequest(workspace: Workspace, raw: TransformRequest, options: { readonly pageCount?: number | undefined } = {}): TransformResolution {
  if (!Array.isArray(raw.files) || raw.files.length === 0 || raw.files.length > 100) {
    throw inputInvalid("At least one and at most 100 input files are required.", "Pass one or more workspace files.")
  }
  const files = raw.files.map((item) => confinePath(workspace, item, "read"))
  const op = raw.op
  if (typeof op !== "string") throw inputInvalid("A transform operation is required", "Use a listed transform operation.")
  const pair = op === "overlay" || op === "replace_pages"
  if (pair && files.length !== 2) {
    throw inputInvalid(`"${op}" takes exactly two input files`, "Pass the original PDF first and the revised PDF second.")
  }
  if (!pair && op !== "merge" && op !== "images_to_pdf" && files.length !== 1) {
    throw inputInvalid(`"${op}" takes exactly one input file`, "Pass one workspace input file.")
  }
  if ((raw.cell !== undefined && op !== "edit_cell") || (raw.length !== undefined && op !== "measure_length")) {
    throw inputInvalid("The cell or length option does not match the transform", "Use cell only with edit_cell and length only with measure_length.")
  }
  if (pair || op === "edit_cell" || op === "measure_length") {
    const fields = ["op", "files", "outPath", "review", "cell", "length"]
    const extra = Object.keys(raw).find((key) => !fields.includes(key))
    if (extra !== undefined) throw inputInvalid(`"${extra}" does not apply to "${op}"`, "Omit unrelated transform options.")
  }
  pageFlags(raw.pages)
  if (raw.deletePages !== undefined) {
    pageTokensOf(raw.deletePages, "delete page selection")
  }
  if (raw.checkOnly === true && op !== "repair" && op !== "pdfa") {
    throw inputInvalid(`checkOnly does not apply to "${op}"`, "Use checkOnly only with repair or pdfa.")
  }
  if (raw.checkOnly === true && raw.outPath !== undefined) {
    throw inputInvalid("checkOnly reports without writing and takes no outPath", "Omit outPath, or turn checkOnly off to write a file.")
  }
  if ((op === "repair" || op === "pdfa") && raw.checkOnly === true) {
    const request: TransformRequest = { ...raw, files: files.map((file) => file.absolute), outPath: undefined }
    return {
      request,
      files,
      checkOnly: true,
      output: { relative: files[0]?.relative ?? "", absolute: files[0]?.absolute ?? "", exists: false },
      overwrites: [],
    }
  }
  if (op !== "split" && (raw.outPath === undefined || typeof raw.outPath !== "string" || raw.outPath.trim() === "")) {
    throw inputInvalid(`"${op}" needs an output path`, "Pass outPath for the result, or checkOnly for repair or pdfa.")
  }
  const validatePrinted = (value: unknown, what: string, max = MAX_TEXT_VALUE_LENGTH): void => {
    if (value !== undefined) boundedText(value, what, max)
  }
  switch (op) {
    case "split": {
      if (raw.outline !== undefined && !["keep", "files", "none"].includes(raw.outline)) throw inputInvalid("outline must be keep, files or none", "Use keep, files or none.")
      validateSplitSelectors(raw)
      const first = files[0]
      if (first === undefined) throw inputInvalid("split needs one input file", "Pass a workspace PDF file.")
      const stem = stemOf(first.relative)
      const resolved = resolveSplitPlan(workspace, raw, files, stem, options.pageCount)
      if (resolved.split === undefined) {
        return {
          request: resolved.request,
          files,
          checkOnly: false,
          splitPending: true,
          output: resolved.output,
          overwrites: [],
        }
      }
      return {
        request: resolved.request,
        files,
        checkOnly: false,
        split: resolved.split,
        output: resolved.output,
        overwrites: resolved.split.overwrites,
      }
    }
    case "overlay":
    case "replace_pages":
      break
    case "edit_cell": {
      const cell = raw.cell
      if (!cell || ![cell.page, cell.table, cell.row, cell.column].every((n) => Number.isSafeInteger(n) && n >= 1 && n <= 2147483647)) {
        throw inputInvalid("edit_cell needs a valid cell location", "Pass 1-based page, table, row and column numbers in cell.")
      }
      boundedText(cell.text, "replacement cell value")
      break
    }
    case "measure_length": {
      const length = raw.length
      if (!length || !Number.isSafeInteger(length.page) || length.page < 1 || length.page > 2147483647 ||
        ![length.x1, length.y1, length.x2, length.y2].every((n) => Number.isFinite(n) && n >= 0 && n <= 1000000) ||
        (length.x1 === length.x2 && length.y1 === length.y2) || !["pt", "in", "ft", "mm", "cm", "m", "yd"].includes(length.unit)) {
        throw inputInvalid("measure_length needs a valid dimension", "Pass a 1-based page, two distinct points in page space and a supported unit in length.")
      }
      break
    }
    case "merge": {
      if (raw.outline !== undefined && !["keep", "files", "none"].includes(raw.outline)) throw inputInvalid("outline must be keep, files or none", "Use keep, files or none.")
      break
    }
    case "pages": {
      if (raw.degrees !== undefined && (!Number.isInteger(raw.degrees) || raw.degrees % 90 !== 0)) throw inputInvalid("Rotation degrees must be a multiple of 90", "Pass degrees as 90, 180, 270 and so on.")
      break
    }
    case "rotate": {
      if (raw.degrees === undefined || !Number.isInteger(raw.degrees) || raw.degrees % 90 !== 0) {
        throw inputInvalid("rotate needs degrees as a multiple of 90", "Pass degrees as 90, 180 or 270.")
      }
      break
    }
    case "crop": {
      if (raw.box !== undefined) validateBox(raw.box, "Box")
      break
    }
    case "resize": {
      validatePrinted(raw.size, "Page size")
      if (raw.size === undefined) throw inputInvalid("resize needs a size", "Pass the target paper as a4, letter or WxH such as 210x297mm.")
      break
    }
    case "compress": {
      if (raw.quality !== undefined) {
        if (raw.images !== true) throw inputInvalid("compress takes a quality only with images", "Set images true to re-encode images at this quality.")
        if (!Number.isInteger(raw.quality) || raw.quality < 1 || raw.quality > 100) throw inputInvalid("Quality is outside 1-100", "Pass a whole number between 1 and 100.")
      }
      if (raw.maxDpi !== undefined && (!Number.isFinite(raw.maxDpi) || raw.maxDpi < 36 || raw.maxDpi > 600)) throw inputInvalid("maxDpi is outside 36-600", "Pass a number between 36 and 600.")
      break
    }
    case "repair":
    case "pdfa":
      break
    case "images_to_pdf": {
      validatePrinted(raw.pageSize, "Page size")
      if (raw.margin !== undefined && (!Number.isFinite(raw.margin) || raw.margin < 0)) throw inputInvalid("margin must be at least 0", "Pass a non-negative margin in points.")
      break
    }
    case "nup": {
      if (raw.perSheet !== undefined && ![2, 4, 6, 9, 16].includes(raw.perSheet)) throw inputInvalid("perSheet must be 2, 4, 6, 9 or 16", "Choose one of the supported page grids.")
      validatePrinted(raw.sheet, "Sheet size")
      if (raw.order !== undefined && !["row", "col", "rtl"].includes(raw.order)) throw inputInvalid("order must be row, col or rtl", "Use row, col or rtl.")
      if (raw.gutter !== undefined && (!Number.isFinite(raw.gutter) || raw.gutter < 0)) throw inputInvalid("gutter must be at least 0", "Pass a non-negative gutter.")
      if (raw.margin !== undefined && (!Number.isFinite(raw.margin) || raw.margin < 0)) throw inputInvalid("margin must be at least 0", "Pass a non-negative margin.")
      break
    }
    case "booklet": {
      validatePrinted(raw.sheet, "Sheet size")
      if (raw.gutter !== undefined && (!Number.isFinite(raw.gutter) || raw.gutter < 0)) throw inputInvalid("gutter must be at least 0", "Pass a non-negative gutter.")
      if (raw.margin !== undefined && (!Number.isFinite(raw.margin) || raw.margin < 0)) throw inputInvalid("margin must be at least 0", "Pass a non-negative margin.")
      break
    }
    case "margins": {
      if (raw.all === undefined && raw.top === undefined && raw.right === undefined && raw.bottom === undefined && raw.left === undefined) {
        throw inputInvalid("margins needs at least one margin value", "Pass all, or top/right/bottom/left in points.")
      }
      for (const [name, value] of [["all", raw.all], ["top", raw.top], ["right", raw.right], ["bottom", raw.bottom], ["left", raw.left]] as const) {
        if (value !== undefined && (!Number.isFinite(value) || value < 0)) throw inputInvalid(`${name} margin must be at least 0`, "Pass non-negative margins in points.")
      }
      break
    }
    case "greyscale":
      break
    case "remove_watermarks": {
      if (raw.remove !== undefined) validatePrinted(raw.remove, "Watermark IDs")
      break
    }
    case "accessibility_repair": {
      const alts = raw.alts ?? []
      const decoratives = raw.decoratives ?? []
      if (!Array.isArray(alts) || !Array.isArray(decoratives) || alts.length > 32 || decoratives.length > 32) {
        throw inputInvalid("alts and decoratives may each hold at most 32 entries", "Narrow the accessibility fixes.")
      }
      if (raw.title !== undefined) validatePrinted(raw.title, "Document title")
      if (raw.lang !== undefined) {
        if (typeof raw.lang !== "string" || [...raw.lang].length > MAX_TEXT_VALUE_LENGTH || !validBcp47(raw.lang)) {
          throw inputInvalid("Invalid document language", "Pass a BCP 47 language tag such as en or de-DE.")
        }
      }
      if (raw.noAuto === true && raw.title === undefined && raw.lang === undefined && alts.length === 0 && decoratives.length === 0) {
        throw inputInvalid("accessibility_repair has nothing to do", "Omit noAuto for automatic repairs, or pass title, lang, alts or decoratives.")
      }
      for (const alt of alts) {
        if (typeof alt !== "string" || hasControl(alt) || [...alt].length > MAX_TEXT_VALUE_LENGTH) {
          throw inputInvalid("Invalid alt text fix", "Use PAGE:INDEX=TEXT with 1-based page and index and non-whitespace text, with no control characters.")
        }
        const equals = alt.indexOf("=")
        if (equals === -1) throw inputInvalid("Invalid alt text fix", "Use PAGE:INDEX=TEXT with 1-based page and index and non-whitespace text.")
        const locator = parseAccessibilityLocator(alt.slice(0, equals))
        const text = alt.slice(equals + 1)
        if (locator === undefined || text.trim() === "") {
          throw inputInvalid("Invalid alt text fix", "Use PAGE:INDEX=TEXT with 1-based page and index and non-whitespace text.")
        }
      }
      for (const decoration of decoratives) {
        if (typeof decoration !== "string" || hasControl(decoration) || [...decoration].length > MAX_TEXT_VALUE_LENGTH) {
          throw inputInvalid("Invalid decorative figure fix", "Use PAGE:INDEX with 1-based page and index.")
        }
        if (parseAccessibilityLocator(decoration) === undefined) {
          throw inputInvalid("Invalid decorative figure fix", "Use PAGE:INDEX with 1-based page and index.")
        }
      }
      break
    }
    default:
      throw inputInvalid(`"${String(op)}" is not a transform this plugin runs`, "Use a listed transform operation.")
  }
  const output = plannedSingleOutput(workspace, raw.outPath ?? "", files, "Output")
  const request: TransformRequest = { ...raw, files: files.map((file) => file.absolute), outPath: output.absolute }
  return {
    request,
    files,
    checkOnly: false,
    output,
    overwrites: output.exists ? [output] : [],
  }
}

export function resolveExportRequest(workspace: Workspace, raw: ExportRequest): ExportResolution {
  const file = confinePath(workspace, raw.file, "read")
  if (!["md", "txt", "docx", "xlsx"].includes(raw.to)) throw inputInvalid("Unsupported export format", "Use md, txt, docx or xlsx; json export is not exposed by this plugin.")
  pageFlags(raw.pages)
  if (raw.images !== undefined && raw.images !== "none" && raw.images !== "dir") throw inputInvalid("images must be none or dir", "Use none or dir.")
  if (raw.imagesDir !== undefined) {
    if (raw.to !== "md" || raw.images === "none") throw inputInvalid("imagesDir is only used for Markdown figures", "Set to md without images none, or omit imagesDir.")
    if (typeof raw.imagesDir !== "string" || raw.imagesDir.trim() === "") throw inputInvalid("imagesDir is empty", "Pass a workspace folder path.")
  }
  if (raw.textMode !== undefined && !["paragraphs", "lines", "layout"].includes(raw.textMode)) throw inputInvalid("textMode must be paragraphs, lines or layout", "Choose a listed text mode.")
  if (raw.pageBreaks !== undefined && raw.pageBreaks !== "none" && raw.pageBreaks !== "ff") throw inputInvalid("pageBreaks must be none or ff", "Use none or ff.")
  if (raw.tables !== undefined && !["auto", "lattice", "stream", "none"].includes(raw.tables)) throw inputInvalid("tables must be auto, lattice, stream or none", "Choose a listed table mode.")
  if (raw.sheets !== undefined && !["table", "page", "document"].includes(raw.sheets)) throw inputInvalid("sheets must be table, page or document", "Choose a listed sheet mode.")
  if (raw.ocr !== undefined && !["off", "auto", "force"].includes(raw.ocr)) throw inputInvalid("ocr must be off, auto or force", "Choose an OCR mode.")
  if (raw.lang !== undefined) {
    if (!Array.isArray(raw.lang) || raw.lang.length > 8 || raw.lang.some((item) => typeof item !== "string" || item.trim() === "" || hasControl(item))) {
      throw inputInvalid("lang must be up to 8 non-empty language tags", "Pass language hints such as [\"en\"] or [\"ar\"].")
    }
  }
  if (raw.dpi !== undefined && (!Number.isFinite(raw.dpi) || raw.dpi < 72 || raw.dpi > 600)) throw inputInvalid("dpi is outside 72-600", "Pass a number between 72 and 600.")
  const output = plannedSingleOutput(workspace, raw.outPath, [file], "Export output")
  let figuresDir: ConfinedPath | undefined
  if (raw.to === "md" && raw.images !== "none") {
    const sibling = (() => {
      const at = output.relative.lastIndexOf("/")
      const folder = at === -1 ? "" : output.relative.slice(0, at + 1)
      const name = at === -1 ? output.relative : output.relative.slice(at + 1)
      const dot = name.lastIndexOf(".")
      const stem = dot <= 0 ? name : name.slice(0, dot)
      return `${folder}${stem}_images`
    })()
    const rawFigures = raw.imagesDir ?? sibling
    if (raw.imagesDir !== undefined) {
      if (/[{}]/u.test(posix.basename(rawFigures.trim())) || hasControl(posix.basename(rawFigures.trim()))) throw inputInvalid("imagesDir has an unsafe folder name", "Use a plain folder name.")
    }
    figuresDir = confineFiguresDir(workspace, rawFigures)
    if (figuresDir.absolute === file.absolute) throw inputInvalid("The figures folder cannot be the input file", "Choose a separate folder.")
    if (figuresDir.absolute === output.absolute) throw inputInvalid("The figures folder cannot be the output file", "Choose a separate folder.")
  }
  const request: ExportRequest = { ...raw, file: file.absolute, outPath: output.absolute }
  return {
    request,
    file,
    output,
    ...(figuresDir === undefined ? {} : { figuresDir }),
    overwrites: output.exists ? [output] : [],
  }
}

export function resolveAnnotateRequest(workspace: Workspace, raw: AnnotateRequest): SingleOutputResolution {
  const file = confinePath(workspace, raw.file, "read")
  const output = plannedSingleOutput(workspace, raw.outPath, [file], "Annotated output")
  const op = raw.op
  if (typeof op !== "string") throw inputInvalid("An annotation operation is required", "Use annotate, stamp, number, link, metadata or header_footer.")
  const optionalText = (value: unknown, what: string): void => {
    if (value !== undefined) boundedText(value, what)
  }
  switch (op) {
    case "annotate": {
      if (raw.page === undefined || !Number.isInteger(raw.page) || raw.page < 1) throw inputInvalid("annotate needs a positive page", "Pass the 1-based page the annotation sits on.")
      if (raw.type === undefined) throw inputInvalid("annotate needs a type", "Pass type as highlight, underline, note, square and so on.")
      const allowedTypes = ["highlight", "underline", "strike", "squiggly", "note", "square", "circle", "caret", "freetext"]
      if (!allowedTypes.includes(raw.type)) throw inputInvalid(`Unsupported annotation type "${String(raw.type)}"`, "Use a listed annotation type.")
      if (raw.box !== undefined) validateBox(raw.box, "Box")
      optionalText(raw.text, "Annotation text")
      optionalText(raw.author, "Author")
      optionalText(raw.subject, "Subject")
      optionalText(raw.color, "Colour")
      optionalText(raw.fill, "Fill")
      if (raw.opacity !== undefined && (!Number.isFinite(raw.opacity) || raw.opacity < 0 || raw.opacity > 1)) throw inputInvalid("opacity must be from 0 to 1", "Pass a number between 0 and 1.")
      if (raw.size !== undefined && (!Number.isFinite(raw.size) || raw.size < 1)) throw inputInvalid("size must be at least 1", "Pass a positive type size.")
      break
    }
    case "stamp": {
      if (raw.text === undefined || typeof raw.text !== "string" || raw.text.trim() === "") {
        throw inputInvalid("stamp needs text", "Pass the words to stamp.")
      }
      boundedText(raw.text, "Stamp text")
      pageFlags(raw.pages)
      optionalText(raw.position, "Position")
      optionalText(raw.color, "Colour")
      if (raw.size !== undefined && (!Number.isFinite(raw.size) || raw.size < 1)) throw inputInvalid("size must be at least 1", "Pass a positive type size.")
      if (raw.opacity !== undefined && (!Number.isFinite(raw.opacity) || raw.opacity < 0 || raw.opacity > 1)) throw inputInvalid("opacity must be from 0 to 1", "Pass a number between 0 and 1.")
      break
    }
    case "number": {
      if (raw.start !== undefined && (!Number.isInteger(raw.start) || raw.start < 1)) throw inputInvalid("start must be a positive integer", "Pass the first page number.")
      if (raw.digits !== undefined && (!Number.isInteger(raw.digits) || raw.digits < 1 || raw.digits > 12)) throw inputInvalid("digits must be 1 to 12", "Pass a whole number between 1 and 12.")
      optionalText(raw.bates, "Bates prefix")
      optionalText(raw.numberFormat, "Number label")
      optionalText(raw.position, "Position")
      optionalText(raw.color, "Colour")
      if (raw.size !== undefined && (!Number.isFinite(raw.size) || raw.size < 1)) throw inputInvalid("size must be at least 1", "Pass a positive type size.")
      if (raw.opacity !== undefined && (!Number.isFinite(raw.opacity) || raw.opacity < 0 || raw.opacity > 1)) throw inputInvalid("opacity must be from 0 to 1", "Pass a number between 0 and 1.")
      pageFlags(raw.pages)
      break
    }
    case "link": {
      if (raw.page === undefined || !Number.isInteger(raw.page) || raw.page < 1) throw inputInvalid("link needs a page", "Pass the 1-based page the link sits on.")
      if (raw.box === undefined) throw inputInvalid("link needs a box", "Pass the clickable area as x,y,w,h.")
      validateBox(raw.box, "Box")
      if (raw.uri === undefined && raw.gotoPage === undefined && raw.dest === undefined) {
        throw inputInvalid("link needs a target", "Pass uri, gotoPage or dest for the link.")
      }
      optionalText(raw.uri, "Link URI")
      optionalText(raw.dest, "Destination")
      if (raw.gotoPage !== undefined && (!Number.isInteger(raw.gotoPage) || raw.gotoPage < 1)) throw inputInvalid("gotoPage must be a positive integer", "Pass the 1-based destination page.")
      break
    }
    case "metadata": {
      if (raw.title === undefined && raw.author === undefined && raw.subject === undefined && raw.keywords === undefined) {
        throw inputInvalid("metadata needs at least one field", "Pass title, author, subject or keywords.")
      }
      optionalText(raw.title, "Title")
      optionalText(raw.author, "Author")
      optionalText(raw.subject, "Subject")
      optionalText(raw.keywords, "Keywords")
      break
    }
    case "header_footer": {
      const slots = [raw.topLeft, raw.topCenter, raw.topRight, raw.bottomLeft, raw.bottomCenter, raw.bottomRight]
      const usedSlots = slots.filter((slot): slot is string => typeof slot === "string" && slot !== "")
      if (usedSlots.length === 0) {
        throw inputInvalid("header_footer needs text for at least one slot", "Pass topLeft, topCenter, topRight, bottomLeft, bottomCenter or bottomRight.")
      }
      for (const slot of usedSlots) {
        if (hasControl(slot)) throw inputInvalid("Header or footer text carries a control character", "Pass one line of plain text.")
        if ([...slot].length > MAX_TEXT_VALUE_LENGTH) {
          throw inputInvalid(`Header or footer text is over the ${MAX_TEXT_VALUE_LENGTH}-character preview limit`, `Shorten the header or footer text to at most ${MAX_TEXT_VALUE_LENGTH} characters.`)
        }
      }
      optionalText(raw.date, "Date label")
      if (raw.size !== undefined && (!Number.isFinite(raw.size) || raw.size < 1)) throw inputInvalid("size must be at least 1", "Pass a positive type size.")
      if (raw.margin !== undefined && (!Number.isFinite(raw.margin) || raw.margin < 0)) throw inputInvalid("margin must be at least 0", "Pass a non-negative margin.")
      if (raw.opacity !== undefined && (!Number.isFinite(raw.opacity) || raw.opacity < 0 || raw.opacity > 1)) throw inputInvalid("opacity must be from 0 to 1", "Pass a number between 0 and 1.")
      pageFlags(raw.pages)
      break
    }
    default:
      throw inputInvalid(`"${String(op)}" is not an annotation this plugin runs`, "Use annotate, stamp, number, link, metadata or header_footer.")
  }
  const request: AnnotateRequest = { ...raw, file: file.absolute, outPath: output.absolute }
  return {
    request,
    file,
    output,
    overwrites: output.exists ? [output] : [],
  }
}

export function resolveFormRequest(workspace: Workspace, raw: FormRequest): SingleOutputResolution {
  const file = confinePath(workspace, raw.file, "read")
  const output = plannedSingleOutput(workspace, raw.outPath, [file], "Form output")
  if (raw.op !== "fill" && raw.op !== "flatten") throw inputInvalid(`Unsupported form operation "${String(raw.op)}"`, "Use fill or flatten.")
  if (raw.op === "fill") {
    if (raw.fields === undefined || typeof raw.fields !== "object" || raw.fields === null || Array.isArray(raw.fields)) {
      throw inputInvalid("form fill needs at least one field value", "Pass fields as a non-empty object.")
    }
    const entries = Object.entries(raw.fields)
    if (entries.length === 0) throw inputInvalid("form fill needs at least one field value", "Pass fields as a non-empty object.")
    if (entries.length > MAX_FORM_FIELDS) {
      throw inputInvalid(
        `form fill names ${entries.length} fields, over the ${MAX_FORM_FIELDS}-field preview limit`,
        `Split the call into groups of at most ${MAX_FORM_FIELDS} fields so every value is reviewed.`,
      )
    }
    for (const [name, value] of entries) {
      if (name === "" || name.includes("=") || hasControl(name)) {
        throw inputInvalid(`The field name "${name}" is not usable`, "Pass non-empty form field names without = or control characters.")
      }
      if ([...name].length > 100) throw inputInvalid("A form field name is over the 100-character preview limit", "Shorten the form field name.")
      if (typeof value === "string") {
        if ([...value].length > MAX_TEXT_VALUE_LENGTH) throw inputInvalid(`The value for field "${name}" is over the ${MAX_TEXT_VALUE_LENGTH}-character preview limit`, "Shorten the form value so it can be reviewed exactly.")
      } else if (typeof value !== "boolean") {
        throw inputInvalid(`The value for field "${name}" must be a string or boolean`, "Pass string or boolean form values.")
      }
    }
    if (raw.pages !== undefined || raw.annotations !== undefined) {
      throw inputInvalid("form fill takes no pages or annotations", "Use form flatten for pages and annotations.")
    }
  } else {
    if (raw.fields !== undefined && Object.keys(raw.fields).length > 0) {
      throw inputInvalid("form flatten takes no fields", "Remove fields, or use form fill with field values.")
    }
    pageFlags(raw.pages)
  }
  const request: FormRequest = { ...raw, file: file.absolute, outPath: output.absolute }
  return {
    request,
    file,
    output,
    overwrites: output.exists ? [output] : [],
  }
}

function validRedactFill(fill: string): boolean {
  const lower = fill.toLowerCase()
  if (["white", "black", "transparent", "none", "red", "green", "blue", "gray", "grey"].includes(lower)) return true
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/u.test(lower)
}

function validRedactArea(value: string): boolean {
  const colon = value.indexOf(":")
  if (colon === -1) return false
  const page = value.slice(0, colon).trim().toLowerCase()
  if (page !== "last" && !(positiveDecimalInt(page))) return false
  const fields = value.slice(colon + 1).split(",").map((field) => field.trim())
  if (fields.length !== 4 || fields.some((field) => field === "")) return false
  const numbers = fields.map((field) => Number(field))
  if (numbers.some((number) => !Number.isFinite(number)) || /[nox]/iu.test(fields.join(""))) return false
  const width = numbers[2]
  const height = numbers[3]
  return width !== undefined && height !== undefined && width > 0 && height > 0
}

export function resolveRedactRequest(workspace: Workspace, raw: RedactRequest): SingleOutputResolution {
  const file = confinePath(workspace, raw.file, "read")
  const output = plannedSingleOutput(workspace, raw.outPath, [file], "Redacted output")
  const text = raw.text ?? []
  const pattern = raw.pattern ?? []
  const regex = raw.regex ?? []
  const area = raw.area ?? []
  const id = raw.id ?? []
  for (const [name, list] of [["text", text], ["pattern", pattern], ["regex", regex], ["area", area], ["id", id]] as const) {
    if (!Array.isArray(list)) throw inputInvalid(`redact ${name} must be a list`, `Pass ${name} as an array.`)
  }
  const active = text.length + pattern.length + regex.length + area.length + id.length
  if (active === 0) throw inputInvalid("redact requires at least one of text, pattern, regex, area or id.", "Name what to remove: text, a checked pattern kind, a regular expression, a page area, or a find match id.")
  if (active > MAX_REDACT_TARGETS) {
    throw inputInvalid(
      `redact names ${active} targets, and one redaction shows at most ${MAX_REDACT_TARGETS} in full.`,
      `Split it into calls of ${MAX_REDACT_TARGETS} targets or fewer, so every target is reviewed before it is removed.`,
    )
  }
  const patterns = new Set(["email", "phone", "iban", "card", "date", "url"])
  for (const value of text) {
    if (typeof value !== "string" || value.trim() === "") throw inputInvalid("A redaction text is empty", "Pass non-empty text.")
    if ([...value].length > MAX_TEXT_VALUE_LENGTH || hasControl(value)) throw inputInvalid(`A redaction text is over the ${MAX_TEXT_VALUE_LENGTH}-character preview limit`, "Shorten the text so every target is reviewed.")
  }
  for (const kind of pattern) {
    if (typeof kind !== "string" || !patterns.has(kind)) throw inputInvalid("Unknown redaction pattern", "Use email, phone, iban, card, date or url.")
  }
  for (const expression of regex) {
    if (typeof expression !== "string" || expression.trim() === "") throw inputInvalid("A redaction regular expression is empty", "Pass a non-empty regular expression.")
    if ([...expression].length > MAX_TEXT_VALUE_LENGTH || hasControl(expression)) throw inputInvalid(`A redaction regular expression is over the ${MAX_TEXT_VALUE_LENGTH}-character preview limit`, "Shorten the expression so every target is reviewed.")
    // Rust regex syntax differs from JavaScript; validate only structure here and let the CLI report invalid syntax.
  }
  for (const value of area) {
    if (typeof value !== "string" || !validRedactArea(value.trim())) {
      throw inputInvalid("Invalid redaction area", "Use PAGE:x,y,w,h with one page and positive width and height, for example 1:10,20,100,12.")
    }
  }
  for (const value of id) {
    if (typeof value !== "string" || value.trim() === "" || hasControl(value) || [...value].length > MAX_TEXT_VALUE_LENGTH) {
      throw inputInvalid("Invalid redaction match id", "Pass an id reported by find for this exact file, without control characters.")
    }
  }
  if (raw.fill !== undefined) {
    if (typeof raw.fill !== "string" || !validRedactFill(raw.fill.trim())) {
      throw inputInvalid("Invalid redaction fill colour", 'Use a colour name, #rrggbb, or "none".')
    }
  }
  if (raw.removeHidden !== undefined && typeof raw.removeHidden !== "boolean") throw inputInvalid("removeHidden must be true or false", "Pass a boolean.")
  if (raw.allowIncomplete !== undefined && typeof raw.allowIncomplete !== "boolean") throw inputInvalid("allowIncomplete must be true or false", "Pass a boolean.")
  pageFlags(raw.pages)
  const request: RedactRequest = {
    ...raw,
    file: file.absolute,
    outPath: output.absolute,
    ...(raw.fill === undefined ? {} : { fill: raw.fill.trim() }),
    ...(raw.id === undefined ? {} : { id: id.map((entry) => entry.trim()) }),
  }
  return {
    request,
    file,
    output,
    overwrites: output.exists ? [output] : [],
  }
}
