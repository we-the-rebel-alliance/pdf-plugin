/**
 * Handler table mapping every method in `package.json` `capabilities.methods` to its implementation.
 */
import type { HandlerTable } from "@we-the-rebel-alliance/plugin-contract/register"
import {
  commitAnnotateHandler,
  commitExportHandler,
  commitFormHandler,
  commitRedactHandler,
  commitRenderHandler,
  commitTransformHandler,
  planAnnotateHandler,
  planExportHandler,
  planFormHandler,
  planRedactHandler,
  planRenderHandler,
  planTransformHandler,
} from "./actions.ts"
import {
  pdfDiffHandler,
  pdfInfoHandler,
  pdfSearchHandler,
  pdfTextHandler,
  statusHandler,
} from "./reads.ts"
import type { HandlerDeps } from "./shared.ts"

export type { HandlerDeps } from "./shared.ts"

export function handlersFor(deps: HandlerDeps): HandlerTable {
  return {
    status: statusHandler(deps),
    info: pdfInfoHandler(deps),
    text: pdfTextHandler(deps),
    search: pdfSearchHandler(deps),
    diff: pdfDiffHandler(deps),
    plan_render: planRenderHandler(deps),
    render: commitRenderHandler(deps),
    plan_transform: planTransformHandler(deps),
    transform: commitTransformHandler(deps),
    plan_export: planExportHandler(deps),
    export: commitExportHandler(deps),
    plan_annotate: planAnnotateHandler(deps),
    annotate: commitAnnotateHandler(deps),
    plan_form: planFormHandler(deps),
    form: commitFormHandler(deps),
    plan_redact: planRedactHandler(deps),
    redact: commitRedactHandler(deps),
  }
}
