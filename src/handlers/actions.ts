/**
 * Preview-then-commit action handlers (`pdf.render`, `pdf.transform`, `pdf.export`, `pdf.annotate`, `pdf.form`, and
 * `pdf.redact`). Every preview validates and confines the full request without writing anything; every commit verifies
 * `call.plan`, executes the confined operation through staged outputs, and answers `{ output, trust: "untrusted" }`.
 *
 * A preview names every reviewed value and destination: form field values, metadata and header/footer text are shown
 * exactly as JSON strings, template destinations and overwrite intent are resolved, and plan limits are enforced.
 */
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { confinePath } from "../confine.ts"
import type {
  AnnotateRequest,
  ExportRequest,
  FormRequest,
  PlanReview,
  RedactRequest,
  RenderRequest,
  TransformRequest,
} from "../provider/types.ts"
import {
  inputInvalid,
  MAX_CHANGE_LENGTH,
  MAX_PLAN_CHANGES,
  pdfMayBeSigned,
  planChanges,
  resolveAnnotateRequest,
  resolveExportRequest,
  resolveFormRequest,
  resolveRedactRequest,
  resolveRenderRequest,
  resolveTransformRequest,
  reviewFor,
  snapshotFile,
  snapshotsMatch,
  type FileSnapshot,
  type PlannedOutput,
} from "../validation.ts"
import {
  ACTION_COMMIT_OUTPUT,
  ANNOTATE_INPUT,
  COMMIT_INPUT,
  EXPORT_INPUT,
  FORM_INPUT,
  REDACT_INPUT,
  RENDER_INPUT,
  TRANSFORM_INPUT,
  planOutputSchema,
} from "./schemas.ts"
import { mapError, readPlanPayload, workspaceOf, type HandlerDeps } from "./shared.ts"

const LOCAL_COST = "Runs locally with no external network call or fee."

const q = (value: string): string => JSON.stringify(value)

function overwriteLines(outputs: readonly PlannedOutput[]): string[] {
  return outputs
    .filter((output) => output.exists)
    .map((output) => `Overwrites existing file ${q(output.relative)}.`)
}

function withReview<T extends { readonly review?: PlanReview | undefined }>(request: T, review: PlanReview): T {
  return { ...request, review }
}

function folderOf(template: string): string {
  const at = template.lastIndexOf("/")
  return at === -1 ? "." : template.slice(0, at)
}

function packChangeEntries(entries: readonly string[], what: string): string[] {
  const lines: string[] = []
  let current = ""
  for (const entry of entries) {
    if ([...entry].length > MAX_CHANGE_LENGTH) {
      throw inputInvalid(
        `A ${what} entry is over the ${MAX_CHANGE_LENGTH}-character preview change limit`,
        `Shorten the output paths or reduce the split parts so every reviewed output and overwrite is named within ${MAX_CHANGE_LENGTH} characters.`,
      )
    }
    const next = current === "" ? entry : `${current} ${entry}`
    if ([...next].length <= MAX_CHANGE_LENGTH) {
      current = next
    } else {
      if (current !== "") lines.push(current)
      current = entry
    }
  }
  if (current !== "") lines.push(current)
  return lines
}

function splitDisclosureLines(
  split: {
    readonly template: string
    readonly parts: readonly { readonly pages: readonly number[]; readonly name: string; readonly output: PlannedOutput }[]
    readonly overwrites: readonly PlannedOutput[]
  },
  maxLines: number,
): string[] {
  const entries = split.parts.map((part) => {
    const path = q(part.output.relative)
    return part.output.exists ? `Overwrites existing file ${path}.` : `Writes ${path}.`
  })
  const lines = packChangeEntries(entries, "split output disclosure")
  if (lines.length <= maxLines) return lines
  const first = split.parts[0]
  const last = split.parts[split.parts.length - 1]
  const summary =
    first !== undefined && last !== undefined
      ? `Write ${split.parts.length} parts following ${q(split.template)} (${q(first.name)} to ${q(last.name)}).`
      : `Write ${split.parts.length} parts following ${q(split.template)}.`
  if (split.overwrites.length === 0 && maxLines >= 1 && [...summary].length <= MAX_CHANGE_LENGTH) {
    return [summary]
  }
  const overwriteEntries = split.overwrites.map((output) => `Overwrites existing file ${q(output.relative)}.`)
  const overwriteLines = packChangeEntries(overwriteEntries, "split output disclosure")
  if (1 + overwriteLines.length <= maxLines && [...summary].length <= MAX_CHANGE_LENGTH) {
    return [summary, ...overwriteLines]
  }
  throw inputInvalid(
    `The split preview needs ${lines.length} change lines to disclose ${split.parts.length} expected outputs and every overwrite, over the ${MAX_PLAN_CHANGES}-line contract limit`,
    "Reduce the split parts or selectors, or write to fresh output paths so all expected outputs and overwrites fit within the preview plan size.",
  )
}

function transformDetails(request: TransformRequest): string[] {
  const details: string[] = []
  if (request.op === "overlay") details.push("raster comparison: original-only ink in red, revised-only ink in blue")
  if (request.op === "replace_pages") details.push("match revised pages by label, retain original markups and skip unmatched revised pages")
  if (request.cell) {
    const { page, table, row, column, text } = request.cell
    details.push(`replace page ${page}, table ${table}, row ${row}, column ${column} with ${q(text)}`)
  }
  if (request.length) {
    const { page, x1, y1, x2, y2, unit } = request.length
    details.push(`measure page ${page} from (${x1}, ${y1}) to (${x2}, ${y2}) in page points, using the drawing scale or ${unit} if uncalibrated`)
  }
  if (request.pages !== undefined) details.push(`pages ${q(request.pages)}`)
  if (request.reverse === true) details.push("reverse order")
  if (request.degrees !== undefined) details.push(`rotate ${request.degrees}°`)
  if (request.absolute === true) details.push("absolute rotation")
  if (request.box !== undefined) details.push(`crop box ${q(request.box)}`)
  if (request.size !== undefined) details.push(`paper ${q(request.size)}`)
  if (request.center === true) details.push("centre content")
  if (request.quality !== undefined) details.push(`quality ${request.quality}`)
  if (request.images === true) details.push("recompress images")
  if (request.maxDpi !== undefined) details.push(`max ${request.maxDpi} dpi`)
  if (request.linearize === true) details.push("linearised")
  if (request.every !== undefined) details.push(`every ${request.every} pages`)
  if (request.at !== undefined) details.push(`split at ${q(request.at)}`)
  if (request.ranges !== undefined) details.push(`ranges ${q(request.ranges)}`)
  if (request.pageSize !== undefined) details.push(`paper ${q(request.pageSize)}`)
  if (request.perSheet !== undefined) details.push(`${request.perSheet} per sheet`)
  if (request.sheet !== undefined) details.push(`paper ${q(request.sheet)}`)
  if (request.landscape === true) details.push("landscape")
  if (request.order !== undefined) details.push(`order ${q(request.order)}`)
  if (request.gutter !== undefined) details.push(`gutter ${request.gutter}`)
  if (request.margin !== undefined) details.push(`margin ${request.margin}`)
  if (request.noAutoRotate === true) details.push("keep orientation")
  if (request.rtl === true) details.push("right-to-left")
  if (request.all !== undefined) details.push(`all margins ${request.all}`)
  if (request.top !== undefined) details.push(`top margin ${request.top}`)
  if (request.right !== undefined) details.push(`right margin ${request.right}`)
  if (request.bottom !== undefined) details.push(`bottom margin ${request.bottom}`)
  if (request.left !== undefined) details.push(`left margin ${request.left}`)
  if (request.centre === true) details.push("centre page")
  if (request.noMarkup === true) details.push("keep markup colour")
  if (request.outline !== undefined) details.push(`outline ${q(request.outline)}`)
  if (request.remove !== undefined) {
    details.push(`watermark ${q(request.remove)}`)
  } else if (request.op === "remove_watermarks") {
    details.push('watermark "all"')
  }
  return details
}

/** The transforms that write a new file instead of appending to the source, so no signature stays valid in it. */
const REWRITING_TRANSFORMS: ReadonlySet<TransformRequest["op"]> = new Set([
  "split",
  "merge",
  "overlay",
  "replace_pages",
  "edit_cell",
  "measure_length",
  "pages",
  "compress",
  "repair",
  "nup",
  "booklet",
  "greyscale",
  "pdfa",
  "remove_watermarks",
])

function signatureWarning(action: string): string {
  return `Warning: a source file appears to contain a digital signature; ${action} rewrites the file and breaks existing signatures. The source file keeps its signature.`
}

export function planRenderHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Preview rendering a workspace PDF to PNG, JPEG or WebP without writing. Input: file, output (template with {page}, {stem}); optional sheet, pages, format, dpi, scale, width, height, thumbnail, region, quality, darkPages, background, columns, noAnnotations. Local PDF only, not image editing.",
    input: RENDER_INPUT,
    output: planOutputSchema("render"),
    async run(input) {
      try {
        const ws = workspaceOf(deps)
        const resolution = resolveRenderRequest(ws, input as unknown as RenderRequest)
        const { file, template, sheet } = resolution
        const lines = [`Render pages from ${q(file.relative)} into workspace folder ${q(template.folder.relative)}.`]
        if (template.knownOutputs.length === 1) {
          lines.push(`Write page image ${q(template.knownOutputs[0]?.relative ?? template.template)}.`)
        } else if (template.knownOutputs.length > 1) {
          const names = template.knownOutputs.map((output) => q(output.relative)).join(", ")
          lines.push(
            names.length <= 350
              ? `Write ${template.knownOutputs.length} page images: ${names}.`
              : `Write ${template.knownOutputs.length} page images following ${q(template.template)}.`,
          )
        } else {
          lines.push(`Write one image per page, following ${q(template.template)}.`)
        }
        lines.push(...overwriteLines(template.overwrites))
        if (sheet !== undefined) {
          lines.push(`Also write a contact sheet at ${q(sheet.relative)}.`)
          if (sheet.exists) lines.push(`Overwrites existing file ${q(sheet.relative)}.`)
        }
        const review = reviewFor(resolution.overwrites, [resolution.file])
        return {
          method: "render",
          output: { operation: "render", outputPath: template.folder.relative },
          changes: planChanges(lines),
          cost: LOCAL_COST,
          trust: TRUST,
          payload: withReview(resolution.request, review),
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function commitRenderHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Commit a previewed PDF render with planId from plan_render. Stages images privately and rechecks inputs and overwrites; local PDF output only, not standalone image editing.",
    input: COMMIT_INPUT,
    output: ACTION_COMMIT_OUTPUT,
    async run(_input, call: MethodCall) {
      try {
        const req = readPlanPayload<RenderRequest>(call, "render")
        const result = await deps.provider.render(workspaceOf(deps), req, call.signal)
        return {
          output: { operation: "render", outputPath: folderOf(req.output), result },
          trust: TRUST,
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function planTransformHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Preview a local PDF transform without writing. Input: op, files, outPath and op options. Use overlay or replace_pages for [original, revised], edit_cell with cell, measure_length with length, or choose a page, layout, conversion or repair operation from op.",
    input: TRANSFORM_INPUT,
    output: planOutputSchema("transform"),
    async run(input) {
      try {
        const ws = workspaceOf(deps)
        const raw = input as unknown as TransformRequest
        let resolution = resolveTransformRequest(ws, raw)
        let metadataSnapshot: FileSnapshot | undefined
        if (raw.op === "split" && resolution.splitPending === true) {
          const source = resolution.files[0]
          if (source === undefined) throw inputInvalid("split needs one input file", "Pass one workspace PDF file.")
          const before = snapshotFile(source.absolute)
          const info = await deps.provider.info(ws, { file: source.absolute, sections: ["info"] })
          const after = snapshotFile(source.absolute)
          if (!snapshotsMatch(before, after)) {
            throw inputInvalid("The input changed while its page count was read", "Preview again so the split is planned from one unchanged input.")
          }
          const infoDoc = info.info
          const count = typeof infoDoc === "object" && infoDoc !== null && !Array.isArray(infoDoc)
            ? (infoDoc as Record<string, unknown>).page_count
            : undefined
          if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 1) {
            throw inputInvalid("The PDF page count could not be read for split", "Check the PDF file and try previewing again.")
          }
          metadataSnapshot = after
          resolution = resolveTransformRequest(ws, raw, { pageCount: count })
        }
        const request = resolution.request as TransformRequest
        if (resolution.checkOnly) {
          const first = resolution.files[0]
          const review = reviewFor([], resolution.files)
          return {
            method: "transform",
            output: { operation: request.op, outputPath: first?.absolute ?? "" },
            changes: planChanges([
              request.op === "pdfa"
                ? "Check PDF/A-2b preflight without writing anything."
                : "Check the file for damage and report it, without writing anything.",
            ]),
            cost: LOCAL_COST,
            trust: TRUST,
            payload: withReview(resolution.request, review),
          }
        }
        const sourceNames = resolution.files.map((file) => file.relative).join(", ")
        const lines = [
          request.deletePages !== undefined
            ? `Delete pages ${q(request.deletePages)} from ${sourceNames}; apply ${q(request.op)} and write ${q(resolution.output.relative)}.`
            : `Apply ${q(request.op)} to ${sourceNames} and write ${q(resolution.output.relative)}.`,
        ]
        if (REWRITING_TRANSFORMS.has(request.op) && resolution.files.some((file) => pdfMayBeSigned(file.absolute))) {
          lines.push(signatureWarning(request.op === "compress" ? "compressing" : `"${request.op}"`))
        }
        if (request.op !== "accessibility_repair") {
          const details = transformDetails(request)
          if (details.length > 0) {
            const detailLine = `Transform details: ${details.join(", ")}.`
            if ([...detailLine].length <= MAX_CHANGE_LENGTH) {
              lines.push(detailLine)
            } else {
              lines.push(...packChangeEntries(details.map((entry) => `${entry}.`), "transform details"))
            }
          }
        }
        if (request.op === "split") {
          const split = resolution.split
          if (split === undefined) throw inputInvalid("The split parts could not be planned", "Check the split options and preview again.")
          const disclosure = splitDisclosureLines(split, MAX_PLAN_CHANGES - lines.length)
          lines.push(...disclosure)
          const ranges = split.parts.map((part) => `${part.pages[0] ?? ""}-${part.pages[part.pages.length - 1] ?? ""}`).join(", ")
          const rangeLine = `Part source pages: ${ranges}.`
          if (lines.length < MAX_PLAN_CHANGES && [...rangeLine].length <= MAX_CHANGE_LENGTH) lines.push(rangeLine)
        }
        if (request.op === "accessibility_repair") {
          if (request.title !== undefined) lines.push(`Set document title to ${q(request.title)}.`)
          if (request.lang !== undefined) lines.push(`Set document language to ${q(request.lang)}.`)
          for (const alt of request.alts ?? []) lines.push(`Set figure alt text ${q(alt)}.`)
          for (const decoration of request.decoratives ?? []) lines.push(`Mark figure ${q(decoration)} decorative.`)
          if (request.noAuto === true) lines.push("Skip automatic accessibility fixes.")
        }
        if (request.op !== "split") lines.push(...overwriteLines(resolution.overwrites))
        const review = reviewFor(resolution.overwrites, resolution.files, resolution.split)
        if (metadataSnapshot !== undefined) {
          const reviewed = review.inputs?.[0]
          if (reviewed === undefined || !snapshotsMatch(metadataSnapshot, reviewed)) {
            throw inputInvalid("The input changed after its page count was read", "Preview again so the split is planned from one unchanged input.")
          }
        }
        return {
          method: "transform",
          output: { operation: request.op, outputPath: resolution.output.relative },
          changes: planChanges(lines),
          cost: LOCAL_COST,
          trust: TRUST,
          payload: withReview(request, review),
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function commitTransformHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Commit a previewed PDF transform with planId from plan_transform. Rechecks reviewed inputs, split sets and overwrites before installing locally; local PDFs only.",
    input: COMMIT_INPUT,
    output: ACTION_COMMIT_OUTPUT,
    async run(_input, call: MethodCall) {
      try {
        const req = readPlanPayload<TransformRequest>(call, "transform")
        const ws = workspaceOf(deps)
        const result = await deps.provider.transform(ws, req, call.signal)
        const outputPath = req.outPath === undefined ? req.files[0] ?? "" : confinePath(ws, req.outPath, "write").relative
        return {
          output: { operation: req.op, outputPath, result },
          trust: TRUST,
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function planExportHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Preview exporting a workspace PDF without writing. Input: file, to (md, txt, docx, xlsx), outPath; optional pages, images, imagesDir, pageMarkers, frontMatter, textMode, pageBreaks, keepFurniture, tables, sheets, ocr, lang, fast, dpi. Not for Office or cloud editing.",
    input: EXPORT_INPUT,
    output: planOutputSchema("export"),
    async run(input) {
      try {
        const ws = workspaceOf(deps)
        const resolution = resolveExportRequest(ws, input as unknown as ExportRequest)
        const req = resolution.request as ExportRequest
        const lines = [
          `Export ${q(resolution.file.relative)} as ${req.to} to ${q(resolution.output.relative)}; this creates a workspace copy.`,
        ]
        if (resolution.figuresDir !== undefined) {
          lines.push(`Write any figures into the workspace folder ${q(resolution.figuresDir.relative)}.`)
        }
        lines.push(...overwriteLines(resolution.overwrites))
        const review = reviewFor(resolution.overwrites, [resolution.file])
        return {
          method: "export",
          output: { operation: `export:${req.to}`, outputPath: resolution.output.relative },
          changes: planChanges(lines),
          cost: LOCAL_COST,
          trust: TRUST,
          payload: withReview(req, review),
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function commitExportHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Commit a previewed PDF export with planId from plan_export. Writes a workspace copy; local PDFs only, not editing Office, Notion or cloud files.",
    input: COMMIT_INPUT,
    output: ACTION_COMMIT_OUTPUT,
    async run(_input, call: MethodCall) {
      try {
        const req = readPlanPayload<ExportRequest>(call, "export")
        const ws = workspaceOf(deps)
        const result = await deps.provider.exportPdf(ws, req, call.signal)
        return {
          output: { operation: `export:${req.to}`, outputPath: confinePath(ws, req.outPath, "write").relative, result },
          trust: TRUST,
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

function annotateChange(raw: AnnotateRequest, resolution: {
  readonly file: { readonly relative: string }
  readonly output: PlannedOutput
  readonly overwrites: readonly PlannedOutput[]
}): string[] {
  const target = `Target ${q(resolution.file.relative)}, written to ${q(resolution.output.relative)}.`
  const lines: string[] = []
  switch (raw.op) {
    case "annotate": {
      const details = [
        `type ${q(String(raw.type))}`,
        `page ${raw.page}`,
        ...(raw.box === undefined ? [] : [`box ${q(raw.box)}`]),
        ...(raw.text === undefined ? [] : [`text ${q(raw.text)}`]),
        ...(raw.author === undefined ? [] : [`author ${q(raw.author)}`]),
        ...(raw.subject === undefined ? [] : [`subject ${q(raw.subject)}`]),
        ...(raw.color === undefined ? [] : [`colour ${q(raw.color)}`]),
        ...(raw.fill === undefined ? [] : [`fill ${q(raw.fill)}`]),
        ...(raw.opacity === undefined ? [] : [`opacity ${raw.opacity}`]),
        ...(raw.size === undefined ? [] : [`size ${raw.size}`]),
      ]
      lines.push(`Add annotation with ${details.join(", ")}. ${target}`)
      break
    }
    case "stamp": {
      lines.push(`Stamp ${q(raw.text ?? "")}${raw.diagonal === true ? " diagonally" : ""} on the selected pages. ${target}`)
      const details = [
        ...(raw.pages === undefined ? [] : [`pages ${q(raw.pages)}`]),
        ...(raw.position === undefined ? [] : [`position ${q(raw.position)}`]),
        ...(raw.size === undefined ? [] : [`size ${raw.size}`]),
        ...(raw.color === undefined ? [] : [`colour ${q(raw.color)}`]),
        ...(raw.opacity === undefined ? [] : [`opacity ${raw.opacity}`]),
        ...(raw.rotate === undefined ? [] : [`rotate ${raw.rotate}`]),
        ...(raw.under === true ? ["draw beneath content"] : []),
      ]
      if (details.length > 0) lines.push(`Stamp details: ${details.join(", ")}.`)
      break
    }
    case "number": {
      lines.push(
        raw.bates === undefined
          ? `Number pages from ${raw.start ?? 1} as ${q(raw.numberFormat ?? "{n}")}. ${target}`
          : `Number pages with the Bates prefix ${q(raw.bates)} from ${raw.start ?? 1}. ${target}`,
      )
      const details = [
        ...(raw.start === undefined ? [] : [`start ${raw.start}`]),
        ...(raw.bates === undefined ? [] : [`bates ${q(raw.bates)}`]),
        ...(raw.digits === undefined ? [] : [`digits ${raw.digits}`]),
        ...(raw.numberFormat === undefined ? [] : [`format ${q(raw.numberFormat)}`]),
        ...(raw.position === undefined ? [] : [`position ${q(raw.position)}`]),
        ...(raw.size === undefined ? [] : [`size ${raw.size}`]),
        ...(raw.color === undefined ? [] : [`colour ${q(raw.color)}`]),
        ...(raw.opacity === undefined ? [] : [`opacity ${raw.opacity}`]),
        ...(raw.pages === undefined ? [] : [`pages ${q(raw.pages)}`]),
      ]
      if (details.length > 0) lines.push(`Number details: ${details.join(", ")}.`)
      break
    }
    case "link": {
      const targetDescription = raw.uri !== undefined
        ? `uri ${q(raw.uri)}`
        : raw.gotoPage !== undefined
          ? `page ${raw.gotoPage}`
          : `destination ${q(raw.dest ?? "")}`
      lines.push(`Add a link on page ${raw.page ?? "?"} in box ${q(raw.box ?? "?")} to ${targetDescription}. ${target}`)
      const details = [
        ...(raw.uri === undefined ? [] : [`uri ${q(raw.uri)}`]),
        ...(raw.gotoPage === undefined ? [] : [`gotoPage ${raw.gotoPage}`]),
        ...(raw.dest === undefined ? [] : [`dest ${q(raw.dest)}`]),
      ]
      if (details.length > 1) lines.push(`Link details: ${details.join(", ")}.`)
      break
    }
    case "metadata": {
      lines.push(`Set document metadata in ${q(resolution.file.relative)}, writing ${q(resolution.output.relative)}.`)
      for (const [key, value] of [
        ["title", raw.title],
        ["author", raw.author],
        ["subject", raw.subject],
        ["keywords", raw.keywords],
      ] as const) {
        if (value !== undefined) lines.push(`Set document metadata ${key} to ${q(value)}.`)
      }
      break
    }
    case "header_footer": {
      lines.push(`Add headers and footers to ${q(resolution.file.relative)}, writing ${q(resolution.output.relative)}.`)
      for (const [label, value] of [
        ["top-left", raw.topLeft],
        ["top-centre", raw.topCenter],
        ["top-right", raw.topRight],
        ["bottom-left", raw.bottomLeft],
        ["bottom-centre", raw.bottomCenter],
        ["bottom-right", raw.bottomRight],
      ] as const) {
        if (value !== undefined && value !== "") lines.push(`Set ${label} header/footer text to ${q(value)}.`)
      }
      const details = [
        ...(raw.pages === undefined ? [] : [`pages ${q(raw.pages)}`]),
        ...(raw.date === undefined ? [] : [`date ${q(raw.date)}`]),
        ...(raw.size === undefined ? [] : [`size ${raw.size}`]),
        ...(raw.margin === undefined ? [] : [`margin ${raw.margin}`]),
        ...(raw.opacity === undefined ? [] : [`opacity ${raw.opacity}`]),
        ...(raw.skipFirst === true ? ["skip first page"] : []),
      ]
      if (details.length > 0) lines.push(`Header and footer details: ${details.join(", ")}.`)
      break
    }
    default:
      lines.push(`Apply ${q(String(raw.op))}. ${target}`)
  }
  lines.push(...overwriteLines(resolution.overwrites))
  return lines
}

export function planAnnotateHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Preview adding annotations, stamps, page/Bates numbers, links, metadata or headers/footers to a workspace PDF without writing. Input: op (annotate, stamp, number, link, metadata, header_footer), file, outPath and op fields. Local PDFs only.",
    input: ANNOTATE_INPUT,
    output: planOutputSchema("annotate"),
    async run(input) {
      try {
        const ws = workspaceOf(deps)
        const raw = input as unknown as AnnotateRequest
        const resolution = resolveAnnotateRequest(ws, raw)
        const review = reviewFor(resolution.overwrites, [resolution.file])
        return {
          method: "annotate",
          output: { operation: raw.op, outputPath: resolution.output.relative },
          changes: planChanges(annotateChange(raw, resolution)),
          cost: LOCAL_COST,
          trust: TRUST,
          payload: withReview(resolution.request as AnnotateRequest, review),
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function commitAnnotateHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Commit a previewed PDF annotation, stamp, numbering, link, metadata or header/footer edit with planId from plan_annotate. Local PDF output only.",
    input: COMMIT_INPUT,
    output: ACTION_COMMIT_OUTPUT,
    async run(_input, call: MethodCall) {
      try {
        const req = readPlanPayload<AnnotateRequest>(call, "annotate")
        const ws = workspaceOf(deps)
        const result = await deps.provider.annotate(ws, req, call.signal)
        return {
          output: { operation: req.op, outputPath: confinePath(ws, req.outPath, "write").relative, result },
          trust: TRUST,
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function planFormHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Preview filling or flattening a workspace PDF form without writing. Input: op (fill, flatten), file, outPath; optional fields, pages, annotations. Document scripts never run. Local PDFs only, not Word, Notion or web forms.",
    input: FORM_INPUT,
    output: planOutputSchema("form"),
    async run(input) {
      try {
        const ws = workspaceOf(deps)
        const raw = input as unknown as FormRequest
        const resolution = resolveFormRequest(ws, raw)
        const lines: string[] = []
        if (raw.op === "flatten") {
          lines.push(`Flatten form fields in ${q(resolution.file.relative)} and write ${q(resolution.output.relative)}.`)
          if (pdfMayBeSigned(resolution.file.absolute)) lines.push(signatureWarning("flattening"))
          if (raw.pages !== undefined) lines.push(`Flatten pages ${q(raw.pages)}.`)
          if (raw.annotations === true) lines.push("Flatten annotations into the page content.")
        } else {
          const entries = Object.entries(raw.fields ?? {})
          lines.push(
            `Fill ${entries.length} form field(s) in ${q(resolution.file.relative)} and write ${q(resolution.output.relative)}, with the document's own scripts not run.`,
          )
          for (const [name, value] of entries) {
            lines.push(`Set form field ${q(name)} to ${JSON.stringify(value)}.`)
          }
        }
        lines.push(...overwriteLines(resolution.overwrites))
        const review = reviewFor(resolution.overwrites, [resolution.file])
        return {
          method: "form",
          output: { operation: `form:${raw.op}`, outputPath: resolution.output.relative },
          changes: planChanges(lines),
          cost: LOCAL_COST,
          trust: TRUST,
          payload: withReview(resolution.request as FormRequest, review),
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function commitFormHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Commit a previewed PDF form fill or flatten with planId from plan_form. Document scripts never run; local PDFs only, not Word, Notion or cloud forms.",
    input: COMMIT_INPUT,
    output: ACTION_COMMIT_OUTPUT,
    async run(_input, call: MethodCall) {
      try {
        const req = readPlanPayload<FormRequest>(call, "form")
        const ws = workspaceOf(deps)
        const result = await deps.provider.form(ws, req, call.signal)
        return {
          output: { operation: `form:${req.op}`, outputPath: confinePath(ws, req.outPath, "write").relative, result },
          trust: TRUST,
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

function redactTargets(raw: RedactRequest): string[] {
  const lines: string[] = []
  for (const value of raw.text ?? []) lines.push(`Remove every occurrence of the text ${q(value)}.`)
  for (const kind of raw.pattern ?? []) lines.push(`Remove every checked ${kind} pattern match.`)
  for (const expression of raw.regex ?? []) lines.push(`Remove every match of the regular expression /${expression}/.`)
  for (const area of raw.area ?? []) lines.push(`Clear the area ${area.trim()} entirely.`)
  for (const id of raw.id ?? []) lines.push(`Remove the find match id ${q(id.trim())}.`)
  if (raw.pages !== undefined) lines.push(`Search pages ${raw.pages} for text, patterns and regular expressions.`)
  return lines
}

export function planRedactHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Preview irreversible workspace PDF redaction without writing. Input: file, outPath; optional text, pattern, regex, area, id, pages, fill, allowIncomplete, removeHidden. Local PDFs only, not images or Office files.",
    input: REDACT_INPUT,
    output: planOutputSchema("redact"),
    async run(input) {
      try {
        const ws = workspaceOf(deps)
        const raw = input as unknown as RedactRequest
        const resolution = resolveRedactRequest(ws, raw)
        const options = [
          raw.removeHidden === false
            ? "hidden copies (bookmarks, properties, XMP, annotations, layers, pieceinfo) may remain; set removeHidden true to remove them"
            : "hidden copies in bookmarks, properties, XMP, annotations, layers and pieceinfo are removed",
          `areas are filled with ${q(raw.fill?.trim() ?? "black")}`,
          raw.allowIncomplete === true
            ? "incomplete results are written even if verification finds remaining content"
            : "verification must find no remaining content",
        ]
        const lines = [
          `Permanently redact from ${q(resolution.file.relative)}, writing ${q(resolution.output.relative)}. This is irreversible. Redact is experimental; check the result before sharing.`,
          ...(pdfMayBeSigned(resolution.file.absolute) ? [signatureWarning("redacting")] : []),
          ...redactTargets(raw),
          ...overwriteLines(resolution.overwrites),
          `Redaction options: ${options.join("; ")}.`,
        ]
        const review = reviewFor(resolution.overwrites, [resolution.file])
        return {
          method: "redact",
          output: { operation: "redact", outputPath: resolution.output.relative },
          changes: planChanges(lines),
          cost: LOCAL_COST,
          trust: TRUST,
          payload: withReview(resolution.request as RedactRequest, review),
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function commitRedactHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Commit previewed irreversible PDF redaction with planId from plan_redact. If declined, the source and workspace stay unchanged; local PDFs only.",
    input: COMMIT_INPUT,
    output: ACTION_COMMIT_OUTPUT,
    async run(_input, call: MethodCall) {
      try {
        const req = readPlanPayload<RedactRequest>(call, "redact")
        const ws = workspaceOf(deps)
        const result = await deps.provider.redact(ws, req, call.signal)
        return {
          output: { operation: "redact", outputPath: confinePath(ws, req.outPath, "write").relative, result },
          trust: TRUST,
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}
