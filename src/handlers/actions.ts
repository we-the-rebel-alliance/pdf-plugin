/**
 * Preview-then-commit action handlers (`pdf.render`, `pdf.transform`, `pdf.export`, `pdf.annotate`, `pdf.form`, and
 * `pdf.redact`). Every preview checks workspace path confinement without writing anything; every commit verifies
 * `call.plan`, executes the confined operation, and answers `{ output, trust: "untrusted" }`.
 */
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import { RegisterError, refusal, type MethodCall, type MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { confinePath } from "../confine.ts"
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
import { mapError, readPlanPayload, workspaceOf, type HandlerDeps } from "./shared.ts"

const DEFAULT_RENDER_DIR = "outputs/pdf"
const LOCAL_COST = "Runs locally with no external network call or fee."

export function planRenderHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Preview rendering PDF pages or contact sheets to workspace PNG/JPEG files without writing anything.",
    input: RENDER_INPUT,
    output: planOutputSchema("render"),
    async run(input) {
      try {
        const ws = workspaceOf(deps)
        const raw = input as { readonly file: string; readonly outDir?: string }
        const file = confinePath(ws, raw.file, "read")
        const outDir = confinePath(ws, raw.outDir ?? DEFAULT_RENDER_DIR, "dir")
        const req: RenderRequest = {
          ...(input as unknown as RenderRequest),
          file: file.relative,
          outDir: outDir.relative,
        }
        return {
          method: "render",
          output: { operation: "render", outputPath: outDir.relative },
          changes: [`Render pages from "${file.relative}" into workspace folder "${outDir.relative}".`],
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
          output: { operation: "render", outputPath: req.outDir, result },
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
        const files = raw.files.map((item) => confinePath(ws, item, "read").relative)
        const out = confinePath(ws, raw.outPath, raw.op === "split" ? "dir" : "write")
        const req: TransformRequest = { ...raw, files, outPath: out.relative }
        return {
          method: "transform",
          output: { operation: raw.op, outputPath: out.relative },
          changes: [`Apply "${raw.op}" to ${files.join(", ")} and write "${out.relative}".`],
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
        const result = await deps.provider.transform(workspaceOf(deps), req, call.signal)
        return {
          output: { operation: req.op, outputPath: req.outPath, result },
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
        const req: ExportRequest = { ...raw, file: file.relative, outPath: out.relative }
        return {
          method: "export",
          output: { operation: `export:${raw.format}`, outputPath: out.relative },
          changes: [`Export "${file.relative}" as ${raw.format} to "${out.relative}".`],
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
        const result = await deps.provider.exportPdf(workspaceOf(deps), req, call.signal)
        return {
          output: { operation: `export:${req.format}`, outputPath: req.outPath, result },
          trust: TRUST,
        }
      } catch (error) {
        mapError(error)
      }
    },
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
        const req: AnnotateRequest = { ...raw, file: file.relative, outPath: out.relative }
        return {
          method: "annotate",
          output: { operation: raw.op, outputPath: out.relative },
          changes: [`Apply "${raw.op}" on "${file.relative}" and write "${out.relative}".`],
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
        const result = await deps.provider.annotate(workspaceOf(deps), req, call.signal)
        return {
          output: { operation: req.op, outputPath: req.outPath, result },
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
        const req: FormRequest = { ...raw, file: file.relative, outPath: out.relative }
        return {
          method: "form",
          output: { operation: `form:${raw.op}`, outputPath: out.relative },
          changes: [`${raw.op === "flatten" ? "Flatten" : "Fill"} form fields in "${file.relative}" and write "${out.relative}".`],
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
        const result = await deps.provider.form(workspaceOf(deps), req, call.signal)
        return {
          output: { operation: `form:${req.op}`, outputPath: req.outPath, result },
          trust: TRUST,
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}

export function planRedactHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Preview irreversible redaction of matched text, patterns, or boxes in a PDF without modifying any file.",
    input: REDACT_INPUT,
    output: planOutputSchema("redact"),
    async run(input) {
      try {
        const ws = workspaceOf(deps)
        const raw = input as unknown as RedactRequest
        if (raw.match === undefined && raw.pattern === undefined && raw.rect === undefined) {
          throw new RegisterError(
            refusal("INPUT_INVALID", "redact requires match, pattern, or rect.", "Specify text, a pattern kind, or a rectangle to redact."),
          )
        }
        const file = confinePath(ws, raw.file, "read")
        const out = confinePath(ws, raw.outPath, "write")
        const req: RedactRequest = { ...raw, file: file.relative, outPath: out.relative }
        const target = raw.pattern ?? raw.match ?? (raw.rect ? `rect[${raw.rect.join(",")}]` : "selection")
        return {
          method: "redact",
          output: { operation: "redact", outputPath: out.relative },
          changes: [`Permanently redact (${target}) from "${file.relative}" and write "${out.relative}".`],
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
        const result = await deps.provider.redact(workspaceOf(deps), req, call.signal)
        return {
          output: { operation: "redact", outputPath: req.outPath, result },
          trust: TRUST,
        }
      } catch (error) {
        mapError(error)
      }
    },
  }
}
