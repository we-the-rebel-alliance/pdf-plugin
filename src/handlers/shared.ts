/**
 * Shared handler helpers: workspace resolution, `unguardedAgents` forwarding, `SourceError` -> `RegisterError` refusal
 * mapping, plan extraction, and the overwrite notice every preview gives when its destination already exists.
 */
import { existsSync } from "node:fs"
import { SourceError, TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import { RegisterError, refusal, type MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Workspace } from "../confine.ts"

type RefusalCode = Parameters<typeof refusal>[0]

export interface HandlerDeps {
  readonly workspace: Workspace | (() => Workspace)
  readonly provider: import("../provider/types.ts").PdfProvider
  readonly manifest: import("@we-the-rebel-alliance/plugin-contract/manifest").Manifest
  readonly version: string
  readonly hostVersion: string
  readonly problems?: readonly string[] | undefined
}

export function workspaceOf(deps: HandlerDeps): Workspace {
  return typeof deps.workspace === "function" ? deps.workspace() : deps.workspace
}

export function mapError(error: unknown): never {
  if (error instanceof RegisterError) throw error
  if (error instanceof SourceError) {
    throw new RegisterError(refusal(error.code as RefusalCode, error.what, error.next))
  }
  const message = error instanceof Error ? error.message : String(error)
  throw new RegisterError(refusal("UNAVAILABLE", message, "Check the darkline binary and workspace PDF files, then try again."))
}

export function untrusted<T extends Record<string, unknown>>(data: T): T & { readonly trust: typeof TRUST } {
  return { ...data, trust: TRUST }
}

export function readPlanPayload<T>(call: Pick<MethodCall, "plan">, expectedMethod: string): T {
  const held: unknown = call.plan
  const plan = typeof held === "object" && held !== null && !Array.isArray(held)
    ? (held as Record<string, unknown>)
    : {}
  if (plan.method !== expectedMethod || typeof plan.payload !== "object" || plan.payload === null) {
    throw new RegisterError(
      refusal(
        "PLAN_INVALID",
        `The stored plan is not a valid preview for ${expectedMethod}`,
        `Call plan_${expectedMethod} first, then commit the planId it answers.`,
      ),
    )
  }
  return plan.payload as T
}

/**
 * The sentence a preview adds when its destination already holds a file.
 *
 * The commit replaces it, so the person confirming the plan is told exactly that, and the same wording is used for
 * every action.
 */
export function overwriteNotice(absolutePath: string, relativePath: string): string[] {
  if (!existsSync(absolutePath)) return []
  return [`Overwrites existing file "${relativePath}".`]
}
