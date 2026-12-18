/**
 * Parsed plugin options for `pdf-plugin`. Unknown keys are refused by `register`, and invalid option types or bounds
 * throw `OPTIONS_INVALID` with a plain next step.
 */
import type { AccessLevel } from "@we-the-rebel-alliance/plugin-contract/access"

export interface PdfOptions {
  readonly access: AccessLevel
  readonly allowUntestedHost: boolean
  readonly binaryPath?: string | undefined
  readonly ocrModelsDir?: string | undefined
  readonly maxOutputBytes: number
  readonly timeoutMs: number
}

const ACCESS_LEVELS = new Set<string>(["all", "ask-changes", "read-only"])
export const DEFAULT_MAX_OUTPUT_BYTES = 16 * 1024 * 1024
export const MIN_OUTPUT_BYTES = 65_536
export const MAX_OUTPUT_BYTES = 64 * 1024 * 1024
export const DEFAULT_TIMEOUT_MS = 120_000
export const MIN_TIMEOUT_MS = 1_000
export const MAX_TIMEOUT_MS = 600_000

function optionalNonEmptyString(value: unknown, key: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`OPTIONS_INVALID: options.${key} must be a non-empty string path. Next step: fix or remove options.${key}.`)
  }
  return value.trim()
}

function boundedInt(value: unknown, key: string, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`OPTIONS_INVALID: options.${key} must be an integer between ${min} and ${max}. Next step: fix or remove options.${key}.`)
  }
  return value
}

export function readOptions(raw: unknown): PdfOptions {
  if (raw !== undefined && (typeof raw !== "object" || raw === null || Array.isArray(raw))) {
    throw new Error("OPTIONS_INVALID: options must be an object. Next step: fix the pdf plugin options.")
  }
  const obj = (raw ?? {}) as Record<string, unknown>
  const rawAccess = obj.access
  if (rawAccess !== undefined && (typeof rawAccess !== "string" || !ACCESS_LEVELS.has(rawAccess))) {
    throw new Error('OPTIONS_INVALID: options.access must be "all", "ask-changes", or "read-only". Next step: fix options.access.')
  }
  const rawUntested = obj.allowUntestedHost
  if (rawUntested !== undefined && typeof rawUntested !== "boolean") {
    throw new Error("OPTIONS_INVALID: options.allowUntestedHost must be a boolean. Next step: fix options.allowUntestedHost.")
  }
  return {
    access: (rawAccess as AccessLevel | undefined) ?? "all",
    allowUntestedHost: rawUntested ?? false,
    binaryPath: optionalNonEmptyString(obj.binaryPath, "binaryPath"),
    ocrModelsDir: optionalNonEmptyString(obj.ocrModelsDir, "ocrModelsDir"),
    maxOutputBytes: boundedInt(obj.maxOutputBytes, "maxOutputBytes", DEFAULT_MAX_OUTPUT_BYTES, MIN_OUTPUT_BYTES, MAX_OUTPUT_BYTES),
    timeoutMs: boundedInt(obj.timeoutMs, "timeoutMs", DEFAULT_TIMEOUT_MS, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS),
  }
}
