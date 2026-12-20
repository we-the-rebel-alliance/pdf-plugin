/**
 * Preview-then-commit action handlers (`pdf.render`, `pdf.transform`, `pdf.export`, `pdf.annotate`, `pdf.form`, and
 * `pdf.redact`). Every preview checks workspace path confinement without writing anything; every commit verifies
 * `call.plan`, executes the confined operation, and answers `{ output, trust: "untrusted" }`.
 *
 * A preview names every change the commit will make. `plan_redact` lists every active target, so the person confirming
 * an irreversible redaction sees exactly the text, pattern kinds, regular expressions and areas that will be applied.
 */
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import { RegisterError, refusal, type MethodCall, type MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { confineFiguresDir, confinePath } from "../confine.ts"
import type {
  AnnotateRequest,
  ExportRequest,
  FormRequest,
  RedactRequest,
  RenderRequest,
  TransformRequest,
} from "../provider/types.ts"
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
import { mapError, overwriteNotice, readPlanPayload, workspaceOf, type HandlerDeps } from "./shared.ts"

const LOCAL_COST = "Runs locally with no external network call or fee."
const DEFAULT_RENDER_TEMPLATE = "outputs/pdf/page-{page}.png"

/**
 * The folder part of an output template, so a preview can confine and name it.
 *
 * A preview never creates it: `confinePath` keeps the missing segments of the nearest existing ancestor, so the plan
 * names a folder that does not exist yet without writing to disk. The folder is created in the commit.
 */
function folderOf(template: string): string {
  const at = template.lastIndexOf("/")
  return at === -1 ? "." : template.slice(0, at)
}

export function planRenderHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Preview rendering PDF pages or a contact sheet to workspace PNG/JPEG images without writing anything.",
    input: RENDER_INPUT,
    output: planOutputSchema("render"),
    async run(input) {
      try {
        const ws = workspaceOf(deps)
        const raw = input as { readonly file: string; readonly output?: string; readonly sheet?: string; readonly format?: "png" | "jpeg" | "webp" }
        const file = confinePath(ws, raw.file, "read")
        const extension = raw.format === "jpeg" ? "jpg" : raw.format === "webp" ? "webp" : "png"
        const named = raw.output ?? DEFAULT_RENDER_TEMPLATE
        const template = named.endsWith(`.${extension}`) ? named : `${named}.${extension}`
        const folder = confinePath(ws, folderOf(template), "dir")
        const sheet = raw.sheet === undefined ? undefined : confinePath(ws, raw.sheet, "write")
        const changes = [`Render pages from "${file.relative}" into workspace folder "${folder.relative}".`]
        // A template with no placeholder names one file, so its overwrite is knowable; a per-page template is not.
        if (!template.includes("{page}") && !template.includes("{stem}")) {
          changes.push(...overwriteNotice(confinePath(ws, template, "write").absolute, template))
        }
        if (sheet !== undefined) {
          changes.push(...overwriteNotice(sheet.absolute, sheet.relative), `Also write a contact sheet at "${sheet.relative}".`)
        } else {
          changes.push(`Write one image per page, following "${template}".`)
        }
        const req: RenderRequest = {
          ...(input as unknown as RenderRequest),
          file: file.absolute,
          output: template,
          ...(sheet === undefined ? {} : { sheet: sheet.absolute }),
        }
        return {
          method: "render",
          output: { operation: "render", outputPath: folder.relative },
          changes,
          cost: LOCAL_COST,
          trust: TRUST,
          payload: req,
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function commitRenderHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Commit rendering PDF pages into the previewed workspace folder.",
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
    description: "Preview a PDF transformation (split, merge, pages, rotate, crop, resize, compress, repair, images_to_pdf) without writing.",
    input: TRANSFORM_INPUT,
    output: planOutputSchema("transform"),
    async run(input) {
      try {
        const ws = workspaceOf(deps)
        const raw = input as unknown as TransformRequest
        if (raw.files.length === 0) {
          throw new RegisterError(refusal("INPUT_INVALID", "At least one input file is required.", "Provide one or more workspace files."))
        }
        const files = raw.files.map((item) => confinePath(ws, item, "read").absolute)
        if ((raw.op === "repair" || raw.op === "pdfa") && raw.checkOnly === true) {
          const req: TransformRequest = { ...raw, files, outPath: undefined }
          return {
            method: "transform",
            output: { operation: req.op, outputPath: files[0] as string },
            changes: [
              raw.op === "pdfa"
                ? "Check PDF/A-2b preflight without writing anything."
                : "Check the file for damage and report it, without writing anything.",
            ],
            cost: LOCAL_COST,
            trust: TRUST,
            payload: req,
          }
        }
        if (raw.outPath === undefined) {
          throw new RegisterError(
            refusal("INPUT_INVALID", `${raw.op} needs an output path.`, "Pass outPath for the result, or checkOnly for repair."),
          )
        }
        // A preview only resolves and checks the path. `confinePath` keeps the missing segments of the nearest
        // existing ancestor, so the plan names a folder that does not exist yet without writing to disk; the folder
        // is created in the commit, the only place a preview-then-commit write may touch the filesystem.
        const out = confinePath(ws, raw.outPath, "write")
        const req: TransformRequest = { ...raw, files, outPath: out.absolute }
        // A split template names many parts, so which of them already exist is not knowable from the preview alone.
        const isTemplate = out.relative.includes("{n}") || out.relative.includes("{start}")
        const changes = [
          `Apply "${raw.op}" to ${files.map((path) => confinePath(ws, path, "read").relative).join(", ")} and write "${out.relative}".`,
          ...(isTemplate ? [] : overwriteNotice(out.absolute, out.relative)),
        ]
        return {
          method: "transform",
          output: { operation: raw.op, outputPath: out.relative },
          changes,
          cost: LOCAL_COST,
          trust: TRUST,
          payload: req,
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function commitTransformHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Commit the previewed PDF transformation into the workspace.",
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
    description: "Preview exporting a PDF to Markdown, plain text, DOCX, or XLSX inside the workspace without writing.",
    input: EXPORT_INPUT,
    output: planOutputSchema("export"),
    async run(input) {
      try {
        const ws = workspaceOf(deps)
        const raw = input as unknown as ExportRequest
        const file = confinePath(ws, raw.file, "read")
        const out = confinePath(ws, raw.outPath, "write")
        // The figures folder is named in the confirmation: a Markdown export writes figures there by name, so the
        // person is told which folder it is before the commit runs, not only which file it writes.
        const figures = raw.to === "md" && raw.images !== "none"
          ? confineFiguresDir(ws, raw.imagesDir ?? siblingImagesDir(raw.outPath, ws))
          : undefined
        const req: ExportRequest = { ...raw, file: file.absolute, outPath: out.absolute }
        return {
          method: "export",
          output: { operation: `export:${raw.to}`, outputPath: out.relative },
          changes: [
            `Export "${file.relative}" as ${raw.to} to "${out.relative}".`,
            ...(figures === undefined ? [] : [`Write any figures into the workspace folder "${figures.relative}".`]),
            ...overwriteNotice(out.absolute, out.relative),
          ],
          cost: LOCAL_COST,
          trust: TRUST,
          payload: req,
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function commitExportHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Commit exporting the previewed PDF to a workspace file.",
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

/**
 * The folder an export will write its figures into, named as the person sees it.
 *
 * `darkline` builds it beside the output as `<output stem>_images` (`apps/cli/src/cmd/export.rs`), so the preview
 * resolves that name against the workspace to show the same folder the commit will use.
 */
function siblingImagesDir(outPath: string, workspace: { readonly directory: string }): string {
  const at = outPath.lastIndexOf("/")
  const folder = at === -1 ? "" : outPath.slice(0, at + 1)
  const name = at === -1 ? outPath : outPath.slice(at + 1)
  const dot = name.lastIndexOf(".")
  const stem = dot <= 0 ? name : name.slice(0, dot)
  const sibling = `${folder}${stem}_images`
  return sibling === "" ? workspace.directory : sibling
}


/** The one line a preview uses for an annotation, naming the flags the commit will pass. */
function annotateChange(raw: AnnotateRequest): string {
  switch (raw.op) {
    case "annotate":
      return `Add a ${raw.type ?? "markup"} annotation on page ${raw.page ?? "?"}${raw.box === undefined ? "" : ` in box ${raw.box}`}.`
    case "stamp":
      return `Stamp "${raw.text ?? ""}"${raw.diagonal === true ? " diagonally" : ""} on the selected pages.`
    case "number":
      return raw.bates === undefined
        ? `Number pages from ${raw.start ?? 1} as "${raw.numberFormat ?? "{n"}".`
        : `Number pages with the Bates prefix "${raw.bates}" from ${raw.start ?? 1}.`
    case "link":
      return `Add a link on page ${raw.page ?? "?"} in box ${raw.box ?? "?"} to ${raw.uri ?? raw.dest ?? `page ${raw.gotoPage ?? "?"}`}.`
    case "metadata":
      return "Set the document metadata named in the plan."
    case "header_footer":
      return "Add headers and footers to the selected pages."
    default:
      return `Apply "${String(raw.op)}".`
  }
}

export function planAnnotateHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Preview adding annotations, stamps, page/Bates numbers, links, or metadata to a PDF without writing.",
    input: ANNOTATE_INPUT,
    output: planOutputSchema("annotate"),
    async run(input) {
      try {
        const ws = workspaceOf(deps)
        const raw = input as unknown as AnnotateRequest
        const file = confinePath(ws, raw.file, "read")
        const out = confinePath(ws, raw.outPath, "write")
        const req: AnnotateRequest = { ...raw, file: file.absolute, outPath: out.absolute }
        return {
          method: "annotate",
          output: { operation: raw.op, outputPath: out.relative },
          changes: [
            `${annotateChange(raw)} Target "${file.relative}", written to "${out.relative}".`,
            ...overwriteNotice(out.absolute, out.relative),
          ],
          cost: LOCAL_COST,
          trust: TRUST,
          payload: req,
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function commitAnnotateHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Commit the previewed PDF annotation, stamp, numbering, link, or metadata update.",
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
    description: "Preview filling or flattening PDF form fields without writing.",
    input: FORM_INPUT,
    output: planOutputSchema("form"),
    async run(input) {
      try {
        const ws = workspaceOf(deps)
        const raw = input as unknown as FormRequest
        if (raw.op === "fill" && (raw.fields === undefined || Object.keys(raw.fields).length === 0)) {
          throw new RegisterError(refusal("INPUT_INVALID", "form fill requires at least one field value.", "Pass fields as a non-empty object."))
        }
        const file = confinePath(ws, raw.file, "read")
        const out = confinePath(ws, raw.outPath, "write")
        const req: FormRequest = { ...raw, file: file.absolute, outPath: out.absolute }
        const change = raw.op === "flatten"
          ? `Flatten form fields in "${file.relative}" and write "${out.relative}".`
          : `Fill ${Object.keys(raw.fields ?? {}).length} form field(s) in "${file.relative}" and write "${out.relative}", with the document's own scripts not run.`
        return {
          method: "form",
          output: { operation: `form:${raw.op}`, outputPath: out.relative },
          changes: [change, ...overwriteNotice(out.absolute, out.relative)],
          cost: LOCAL_COST,
          trust: TRUST,
          payload: req,
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function commitFormHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Commit filling or flattening PDF form fields.",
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

/** The most sentences a preview may carry: the contract refuses a plan with more (`planOutputSchema`). */
const MAX_CHANGES = 20

/**
 * The most redaction targets one call may name.
 *
 * A preview must show every target in full, and `changes` holds at most 20 sentences: the opening, the page note and
 * the overwrite notice leave room for 16 targets. Refusing a wider call with a clear message is what keeps the
 * confirmation honest, because a person confirming an irreversible redaction must see every target rather than a
 * count of the ones that did not fit.
 */
const MAX_REDACT_TARGETS = 16

/** The redaction targets as the sentences a person confirms, every one of them, in the order they were named. */
function redactTargets(raw: RedactRequest): string[] {
  const lines: string[] = []
  for (const value of raw.text ?? []) lines.push(`Remove every occurrence of the text "${value}".`)
  for (const kind of raw.pattern ?? []) lines.push(`Remove every checked ${kind} pattern match.`)
  for (const expression of raw.regex ?? []) lines.push(`Remove every match of the regular expression /${expression}/.`)
  for (const area of raw.area ?? []) lines.push(`Clear the area ${area} entirely.`)
  if (raw.pages !== undefined) lines.push(`Search pages ${raw.pages} for text, patterns and regular expressions.`)
  return lines
}

export function planRedactHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Preview irreversible redaction of every named text, pattern, regular expression and area in a PDF without modifying any file.",
    input: REDACT_INPUT,
    output: planOutputSchema("redact"),
    async run(input) {
      try {
        const ws = workspaceOf(deps)
        const raw = input as unknown as RedactRequest
        const active = (raw.text?.length ?? 0) + (raw.pattern?.length ?? 0) + (raw.regex?.length ?? 0) + (raw.area?.length ?? 0)
        if (active === 0) {
          throw new RegisterError(
            refusal(
              "INPUT_INVALID",
              "redact requires at least one of text, pattern, regex, or area.",
              "Name what to remove: the text, a checked pattern kind, a regular expression, or a page area.",
            ),
          )
        }
        if (active > MAX_REDACT_TARGETS) {
          // The preview has to name every target, and the contract's 20-sentence budget holds 16 of them. Refusing is
          // the honest answer: the alternative is a confirmation that hides what the commit will remove.
          throw new RegisterError(
            refusal(
              "INPUT_INVALID",
              `redact names ${active} targets, and one redaction shows at most ${MAX_REDACT_TARGETS} in full.`,
              `Split it into calls of ${MAX_REDACT_TARGETS} targets or fewer, so every target is reviewed before it is removed.`,
            ),
          )
        }
        const file = confinePath(ws, raw.file, "read")
        const out = confinePath(ws, raw.outPath, "write")
        const req: RedactRequest = { ...raw, file: file.absolute, outPath: out.absolute }
        const opening = `Permanently redact from "${file.relative}", writing "${out.relative}".`
        const changes = [opening, ...redactTargets(raw), ...overwriteNotice(out.absolute, out.relative)]
        // The target cap keeps this inside the contract's ceiling; the assertion is a guard on that arithmetic, not a
        // truncation, so a future change to the numbers fails here instead of at a person's confirmation.
        if (changes.length > MAX_CHANGES) {
          throw new RegisterError(
            refusal(
              "INPUT_INVALID",
              `The preview would carry ${changes.length} changes, over the ${MAX_CHANGES} the contract allows.`,
              `Name ${MAX_REDACT_TARGETS} targets or fewer.`,
            ),
          )
        }
        return {
          method: "redact",
          output: { operation: "redact", outputPath: out.relative },
          changes,
          cost: LOCAL_COST,
          trust: TRUST,
          payload: req,
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function commitRedactHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Commit permanent PDF redaction after explicit confirmation.",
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
