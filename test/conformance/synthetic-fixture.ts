/**
 * The programmatic PDF synthetic fixture for plugin-contract conformance.
 *
 * PDF declares no accounts, no sources, no MCP tools and no provider calls. Its six actions are local filesystem
 * writes through the documented fake `darkline` CLI boundary, so this fixture deliberately declares no account
 * aliases, no provider state and no `expectedEffects`: fabricating a generic provider effect for a local file write
 * would be false. It supplies exact positive inputs for every read and preview method, a deterministic answer to
 * permission asks, and a fail-closed synthetic network adapter that refuses every request with no state change or
 * effect.
 *
 * `createFixture(factory = syntheticProviderFixture)` delegates trust to the supplied public factory, compares the
 * returned fixture with an immutable independent reference captured before the factory runs, and never fabricates a
 * trust marker. Newer-kit `options` and controlled `mcpStatus` inputs are opt-in and passed through only when the
 * caller supplies them; authority and execution options stay refused. The pinned contract's generic worker has no
 * local CLI or filesystem effect transport, so local action replay and exact file effects are proven by the direct
 * tests beside this fixture, not by claiming a generic provider effect.
 */
import {
  isTrustedSyntheticFixture,
  syntheticProviderFixture,
  type SyntheticAsk,
  type SyntheticAskDecision,
  type SyntheticFetchRequest,
  type SyntheticFetchResponse,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.ts"

type JsonRecord = Readonly<Record<string, unknown>>

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype", "toJSON"])
const RESERVED_OPTIONS = new Set(["access", "accounts", "allowUntestedHost", "execution"])
const ASK_PROBES = new Set(["normal", "refusal", "approval", "repeat", "uncertain"])

/** The synthetic document marker used by the fixture's local PDF and redaction inputs. */
export const PDF_FIXTURE_MARKER = "SYNTHETIC-PDF-MARKER-236"
/** The synthetic email marker used by the fixture's redaction input. */
export const PDF_FIXTURE_EMAIL = "fixture@example.test"
/** The synthetic stamp text used by the fixture's annotation input. */
export const PDF_FIXTURE_STAMP = "SYNTHETIC-STAMP-236"
/** The synthetic form field and value used by the fixture's form input. */
export const PDF_FIXTURE_FIELD = "fixture_field"
/** The synthetic form value used by the fixture's form input. */
export const PDF_FIXTURE_FIELD_VALUE = "synthetic value"

/** One OpenCode 2.6.7 MCP status shape, compatible with newer-kit `mcpStatus` controls. PDF has no MCP server. */
export type PdfFixtureMcpStatus =
  | { readonly status: "connected" }
  | { readonly status: "pending" }
  | { readonly status: "disabled" }
  | { readonly status: "failed"; readonly error: string }
  | { readonly status: "needs_auth"; readonly error: string }

/** Newer-kit controls kept compatible with the pinned factory; they are passed through only when supplied. */
export interface PdfFixtureControls {
  /** Plugin-specific non-secret options; authority and execution fields stay refused. */
  readonly options?: JsonRecord | undefined
  /** Controlled MCP server status per configured server name; present for newer-kit compatibility only. */
  readonly mcpStatus?: Readonly<Record<string, PdfFixtureMcpStatus>> | undefined
}

export type PdfFixtureFactory = (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture
export type PdfFixtureTrustVerifier = (fixture: unknown) => boolean

interface ExtendedPdfFixtureSpec extends SyntheticProviderFixtureSpec {
  readonly options?: JsonRecord | undefined
  readonly mcpStatus?: Readonly<Record<string, PdfFixtureMcpStatus>> | undefined
}

/** Exact positive inputs for every read and preview method the fixture probes. Commit methods take only `planId`. */
export const PDF_FIXTURE_INPUTS: Readonly<Record<string, JsonRecord>> = {
  status: {},
  info: { file: "fixture.pdf", sections: ["info"] },
  text: { file: "fixture.pdf", pages: "1" },
  search: { mode: "search", files: ["fixture.pdf"], query: PDF_FIXTURE_MARKER },
  diff: { left: "fixture.pdf", right: "fixture-diff.pdf", mode: "changes" },
  plan_render: { file: "fixture.pdf", pages: "1-2", output: "outputs/render/page-{page}.png" },
  plan_transform: {
    op: "compress",
    files: ["fixture.pdf"],
    outPath: "outputs/compressed.pdf",
    images: true,
    quality: 70,
  },
  plan_export: { file: "fixture.pdf", to: "md", outPath: "outputs/export.md" },
  plan_annotate: {
    op: "stamp",
    file: "fixture.pdf",
    outPath: "outputs/stamped.pdf",
    text: PDF_FIXTURE_STAMP,
  },
  plan_form: {
    op: "fill",
    file: "fixture.pdf",
    outPath: "outputs/filled.pdf",
    fields: { [PDF_FIXTURE_FIELD]: PDF_FIXTURE_FIELD_VALUE },
  },
  plan_redact: {
    file: "fixture.pdf",
    outPath: "outputs/redacted.pdf",
    text: [PDF_FIXTURE_MARKER],
    pattern: ["email"],
  },
}

function freezeDeep<T>(value: T, seen = new WeakSet<object>()): T {
  if (typeof value !== "object" && typeof value !== "function") return value
  if (value === null || seen.has(value)) return value
  seen.add(value)
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor !== undefined && "value" in descriptor) freezeDeep(descriptor.value, seen)
  }
  return Object.freeze(value)
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

/**
 * The immutable independent reference for the fixture: plugin identity, account-free state, every exact positive
 * input and no fabricated generic provider mutation effects. It is frozen before any factory is invoked.
 */
export const FIXTURE_REFERENCE = freezeDeep({
  plugin: "pdf",
  accounts: [],
  state: {},
  inputs: PDF_FIXTURE_INPUTS,
  expectedEffects: {},
}) as {
  readonly plugin: string
  readonly accounts: readonly never[]
  readonly state: JsonRecord
  readonly inputs: Readonly<Record<string, JsonRecord>>
  readonly expectedEffects: Readonly<Record<string, never>>
}

const plain = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function deepFrozen(value: unknown): boolean {
  if (value === null || typeof value !== "object") return typeof value !== "function" || true
  if (typeof value === "function") return Object.isFrozen(value)
  if (!Object.isFrozen(value)) return false
  return Reflect.ownKeys(value).every((key) => {
    if (Array.isArray(value) && key === "length") return true
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    return (
      typeof key === "string" &&
      descriptor !== undefined &&
      descriptor.enumerable === true &&
      "value" in descriptor &&
      deepFrozen(descriptor.value)
    )
  })
}

function invalid(what: string): never {
  throw new Error(`SYNTHETIC_FIXTURE_INVALID: ${what}. Next step: fix the createFixture factory or its spec.`)
}

function canonical(value: unknown): string {
  if (value === undefined) return "undefined"
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  )
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(",")}}`
}

function exactDataProblem(actual: unknown, expected: unknown, where: string): string | undefined {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return `${where} must be an array`
    if (actual.length !== expected.length) return `${where} length ${actual.length} != ${expected.length}`
    const allowed = new Set<string>(["length", ...expected.map((_, index) => String(index))])
    for (const key of Reflect.ownKeys(actual)) {
      if (typeof key !== "string" || !allowed.has(key)) return `${where} has unexpected own key ${String(key)}`
    }
    for (let index = 0; index < expected.length; index += 1) {
      const key = String(index)
      if (!Object.hasOwn(actual, key)) return `${where} is sparse at index ${index}`
      const descriptor = Object.getOwnPropertyDescriptor(actual, key)
      if (descriptor === undefined || !("value" in descriptor) || descriptor.enumerable !== true) {
        return `${where}[${index}] must be an enumerable own data property`
      }
      const problem = exactDataProblem(descriptor.value, expected[index], `${where}[${index}]`)
      if (problem !== undefined) return problem
    }
    return undefined
  }
  if (plain(expected)) {
    if (!plain(actual)) return `${where} must be an object`
    for (const key of Reflect.ownKeys(actual)) {
      if (typeof key !== "string") return `${where} has an unexpected symbol key`
      if (!Object.hasOwn(expected, key)) return `${where} has unexpected key ${key}`
    }
    if (Reflect.ownKeys(actual).length !== Object.keys(expected).length) return `${where} keys differ`
    for (const key of Object.keys(expected)) {
      if (!Object.hasOwn(actual, key)) return `${where} is missing key ${key}`
      const descriptor = Object.getOwnPropertyDescriptor(actual, key)
      if (descriptor === undefined || !("value" in descriptor) || descriptor.enumerable !== true) {
        return `${where}.${key} must be an enumerable own data property`
      }
      const problem = exactDataProblem(descriptor.value, (expected as JsonRecord)[key], `${where}.${key}`)
      if (problem !== undefined) return problem
    }
    return undefined
  }
  return Object.is(actual, expected) ? undefined : `${where} value differs`
}

function checkOptions(value: unknown, where: string): void {
  if (!plain(value)) invalid(`${where} must be an object`)
  for (const [key, item] of Object.entries(value)) {
    if (RESERVED_OPTIONS.has(key)) invalid(`${where}.${key} is reserved and cannot be supplied by the fixture`)
    if (FORBIDDEN_KEYS.has(key)) invalid(`${where}.${key} is a forbidden key`)
    if (typeof item === "function" || typeof item === "symbol" || typeof item === "bigint") {
      invalid(`${where}.${key} must be JSON data`)
    }
    if (plain(item)) checkOptions(item, `${where}.${key}`)
    if (Array.isArray(item)) {
      for (const entry of item) if (plain(entry)) checkOptions(entry, `${where}.${key}`)
    }
  }
}

function checkControls(value: unknown): PdfFixtureControls {
  if (!plain(value)) invalid("the fixture controls must be an object")
  for (const key of Object.keys(value)) {
    if (key !== "options" && key !== "mcpStatus") invalid(`controls has unknown field ${key}`)
  }
  if (value.options !== undefined) checkOptions(value.options, "options")
  const mcpStatus = value.mcpStatus
  if (mcpStatus !== undefined) {
    if (!plain(mcpStatus)) invalid("mcpStatus must be a map")
    for (const [name, status] of Object.entries(mcpStatus)) {
      if (FORBIDDEN_KEYS.has(name)) invalid(`mcpStatus.${name} is a forbidden key`)
      if (!plain(status)) invalid(`mcpStatus.${name} must be an object`)
      for (const key of Object.keys(status)) {
        if (FORBIDDEN_KEYS.has(key)) invalid(`mcpStatus.${name}.${key} is a forbidden key`)
        if (key !== "status" && key !== "error") invalid(`mcpStatus.${name} carries an unexpected field`)
      }
      const kind = status.status
      if (kind !== "connected" && kind !== "pending" && kind !== "disabled" && kind !== "failed" && kind !== "needs_auth") {
        invalid(`mcpStatus.${name}.status is invalid`)
      }
      if (kind === "failed" || kind === "needs_auth") {
        if (typeof status.error !== "string" || status.error.trim() === "") {
          invalid(`mcpStatus.${name}.error is required`)
        }
      } else if (Object.keys(status).length !== 1) {
        invalid(`mcpStatus.${name} must carry only status`)
      }
    }
  }
  return value as PdfFixtureControls
}

const actionMethods = [
  "status",
  "info",
  "text",
  "search",
  "diff",
  "plan_render",
  "render",
  "plan_transform",
  "transform",
  "plan_export",
  "export",
  "plan_annotate",
  "annotate",
  "plan_form",
  "form",
  "plan_redact",
  "redact",
] as const

const actionsByMethod = new Map<string, readonly string[]>()
for (const method of actionMethods) {
  let resources: readonly string[]
  if (method === "status") resources = ["default:pdf.status"]
  else if (method.startsWith("plan_") || method === "info" || method === "text" || method === "search" || method === "diff") {
    resources = ["default:pdf.read", "default:file.read"]
  } else {
    resources = [`default:pdf.${method}`, "default:file.read", "default:file.write"]
  }
  actionsByMethod.set(`pdf.${method}`, resources)
}

/**
 * The deterministic fake person's answer to a PDF permission ask: a refusal probe denies and every other valid
 * probe approves. Foreign actions, other account aliases, wrong resources and malformed asks are refused rather than
 * silently approved.
 */
export function pdfAnswerAsk(ask: SyntheticAsk): SyntheticAskDecision {
  if (!plain(ask)) invalid("a permission ask must be an object")
  for (const key of Object.keys(ask)) {
    if (key !== "action" && key !== "resources" && key !== "probe") invalid(`a PDF ask does not accept field ${key}`)
  }
  const action = ask.action
  if (typeof action !== "string" || !actionsByMethod.has(action)) {
    invalid(`the PDF fixture answers only declared PDF asks, not ${JSON.stringify(action)}`)
  }
  const resources = ask.resources
  const expectedResources = actionsByMethod.get(action as string) as readonly string[]
  if (!Array.isArray(resources) || resources.length !== expectedResources.length) {
    invalid(`a ${action} ask must list its declared default-account resources`)
  }
  for (const [index, resource] of resources.entries()) {
    if (typeof resource !== "string" || resource !== expectedResources[index]) {
      invalid(`a ${action} ask named ${JSON.stringify(resource)} instead of ${JSON.stringify(expectedResources[index])}`)
    }
  }
  const probe = ask.probe
  if (typeof probe !== "string" || !ASK_PROBES.has(probe)) {
    invalid(`the PDF fixture has no ask probe ${JSON.stringify(probe)}`)
  }
  return probe === "refusal" ? "deny" : "approve"
}

/**
 * Fail-closed synthetic network adapter: PDF capability methods never call a provider or the network, so any fetch is
 * an unexpected attempt. It throws before touching state or recording an effect.
 */
export function pdfFixtureFetch(request: SyntheticFetchRequest, context: SyntheticProviderContext): SyntheticFetchResponse {
  if (!plain(request) || typeof request.method !== "string" || request.method.trim() === "" || typeof request.url !== "string" || request.url.trim() === "") {
    invalid("the PDF fetch adapter needs a request with method and url")
  }
  if (!plain(context) || typeof context.recordEffect !== "function" || !plain(context.state)) {
    invalid("the PDF fetch adapter needs a fixture context")
  }
  throw new Error(
    `UNAVAILABLE: the PDF capability fixture allows no network request (${request.method} ${request.url}). Next step: use the local PDF files and the fake darkline boundary outside capabilities.`,
  )
}

function fixtureFieldProblem(
  fixture: Record<string, unknown>,
  reference: typeof FIXTURE_REFERENCE,
  expectedOptions: JsonRecord,
  expectedMcpStatus: JsonRecord,
): string | undefined {
  const allowedKeys = new Set(["kind", "plugin", "accounts", "state", "inputs", "expectedEffects", "options", "mcpStatus"])
  const requiredKeys = ["kind", "plugin", "accounts", "state", "inputs", "expectedEffects"]
  for (const key of Reflect.ownKeys(fixture)) {
    if (typeof key !== "string") return `unexpected symbol fixture field ${String(key)}`
    if (!allowedKeys.has(key)) return `unexpected fixture field ${key}`
    const descriptor = Object.getOwnPropertyDescriptor(fixture, key)
    if (descriptor === undefined || !("value" in descriptor) || descriptor.enumerable !== true) {
      return `fixture field ${key} must be an enumerable own data property`
    }
  }
  for (const key of requiredKeys) {
    if (!Object.hasOwn(fixture, key)) return `missing fixture field ${key}`
  }
  if (fixture.kind !== "synthetic-provider-fixture") return "kind"
  if (fixture.plugin !== reference.plugin) {
    return `plugin ${JSON.stringify(fixture.plugin)} != ${JSON.stringify(reference.plugin)}`
  }
  if (!Array.isArray(fixture.accounts)) return "accounts must be an array"
  const accountsProblem = exactDataProblem(fixture.accounts, reference.accounts, "accounts")
  if (accountsProblem !== undefined) return accountsProblem
  if (!plain(fixture.state)) return "state must be an object"
  const stateProblem = exactDataProblem(fixture.state, reference.state, "state")
  if (stateProblem !== undefined) return stateProblem
  if (!plain(fixture.inputs)) return "inputs must be an object"
  const inputsProblem = exactDataProblem(fixture.inputs, reference.inputs, "inputs")
  if (inputsProblem !== undefined) return inputsProblem
  if (!plain(fixture.expectedEffects)) return "expectedEffects must be an object"
  const effectsProblem = exactDataProblem(fixture.expectedEffects, reference.expectedEffects, "expectedEffects")
  if (effectsProblem !== undefined) return effectsProblem
  if (Object.hasOwn(fixture, "options")) {
    const optionsProblem = exactDataProblem(fixture.options, expectedOptions, "options")
    if (optionsProblem !== undefined) return optionsProblem
  }
  if (Object.hasOwn(fixture, "mcpStatus")) {
    const mcpProblem = exactDataProblem(fixture.mcpStatus, expectedMcpStatus, "mcpStatus")
    if (mcpProblem !== undefined) return mcpProblem
  }
  return undefined
}

function assertReferenceMatch(
  fixture: SyntheticProviderFixture,
  reference: typeof FIXTURE_REFERENCE,
  expectedOptions: JsonRecord,
  expectedMcpStatus: JsonRecord,
): void {
  if (!plain(fixture)) invalid("the factory did not return a synthetic provider fixture")
  if (!Object.isFrozen(fixture)) {
    throw new Error(
      "SYNTHETIC_FIXTURE_UNTRUSTED: the supplied factory returned a mutable fixture object. Next step: return the frozen value from the matching public factory.",
    )
  }
  const problem = fixtureFieldProblem(fixture as unknown as Record<string, unknown>, reference, expectedOptions, expectedMcpStatus)
  if (problem !== undefined) {
    invalid(`the factory returned fixture data that differs from the immutable reference (${problem})`)
  }
  if (!deepFrozen(fixture)) {
    throw new Error(
      "SYNTHETIC_FIXTURE_UNTRUSTED: the supplied factory returned mutable or accessor content inside the fixture. Next step: return the recursively frozen value from the matching public factory.",
    )
  }
}

/**
 * Build the exact fixture with any matching public `syntheticProviderFixture` factory. Pass the same public factory
 * to this function and to `runConformance` so both share one trusted identity. A separately loaded public factory is
 * accepted with one argument and its own module checks trust; this module does not apply its pin-local WeakMap to a
 * foreign result. An optional matching trust verifier may still be supplied explicitly.
 */
export function createFixture(factory?: PdfFixtureFactory, controls?: PdfFixtureControls, verifyTrust?: PdfFixtureTrustVerifier): SyntheticProviderFixture
export function createFixture(controls: PdfFixtureControls): SyntheticProviderFixture
export function createFixture(
  factoryOrControls: PdfFixtureFactory | PdfFixtureControls = syntheticProviderFixture,
  maybeControls: PdfFixtureControls = {},
  maybeVerifier?: PdfFixtureTrustVerifier,
): SyntheticProviderFixture {
  const factory = typeof factoryOrControls === "function" ? factoryOrControls : syntheticProviderFixture
  const rawControls = typeof factoryOrControls === "function" ? maybeControls : factoryOrControls
  if (typeof factory !== "function") invalid("the fixture factory must be a function")
  if (maybeVerifier !== undefined && typeof maybeVerifier !== "function") invalid("the trust verifier must be a function")
  const controls = checkControls(rawControls)
  const frozenOptions = controls.options === undefined ? undefined : freezeDeep(clone(controls.options))
  const frozenMcpStatus = controls.mcpStatus === undefined ? undefined : freezeDeep(clone(controls.mcpStatus))
  const expectedOptions: JsonRecord = frozenOptions ?? freezeDeep({})
  const expectedMcpStatus: JsonRecord = frozenMcpStatus ?? freezeDeep({})
  // Capture the immutable reference and freeze the complete specification before the factory runs.
  const reference = freezeDeep(clone(FIXTURE_REFERENCE))
  const spec: ExtendedPdfFixtureSpec = freezeDeep({
    plugin: reference.plugin,
    accounts: clone(reference.accounts) as SyntheticProviderFixtureSpec["accounts"],
    state: clone(reference.state),
    inputs: clone(reference.inputs),
    expectedEffects: clone(reference.expectedEffects) as SyntheticProviderFixtureSpec["expectedEffects"],
    answerAsk: pdfAnswerAsk,
    fetch: pdfFixtureFetch,
    ...(frozenOptions === undefined ? {} : { options: frozenOptions }),
    ...(frozenMcpStatus === undefined ? {} : { mcpStatus: frozenMcpStatus }),
  })
  const result = factory(spec as SyntheticProviderFixtureSpec)
  if (factory !== syntheticProviderFixture && isTrustedSyntheticFixture(result)) {
    throw new Error(
      "SYNTHETIC_FIXTURE_INVALID: an injected local wrapper factory returned a fixture trusted by the local kit, so its hidden callbacks cannot be verified. Next step: pass the public factory directly or a separately loaded public factory.",
    )
  }
  if (maybeVerifier !== undefined) {
    if (!maybeVerifier(result)) {
      throw new Error(
        "SYNTHETIC_FIXTURE_UNTRUSTED: the supplied factory result is not trusted by the matching public factory. Next step: pass the same public factory, or its own trust verifier for a separately loaded kit.",
      )
    }
  } else if (factory === syntheticProviderFixture) {
    if (!isTrustedSyntheticFixture(result)) {
      throw new Error(
        "SYNTHETIC_FIXTURE_UNTRUSTED: the pinned public factory returned an untrusted fixture. Next step: use the public syntheticProviderFixture export unchanged.",
      )
    }
  }
  if (spec.answerAsk !== pdfAnswerAsk || spec.fetch !== pdfFixtureFetch) {
    invalid("the supplied factory substituted the fixture callbacks")
  }
  if (
    spec.plugin !== reference.plugin ||
    exactDataProblem(spec.accounts, reference.accounts, "spec.accounts") !== undefined ||
    exactDataProblem(spec.state, reference.state, "spec.state") !== undefined ||
    exactDataProblem(spec.inputs, reference.inputs, "spec.inputs") !== undefined ||
    exactDataProblem(spec.expectedEffects, reference.expectedEffects, "spec.expectedEffects") !== undefined
  ) {
    invalid("the supplied factory changed the fixture specification")
  }
  if (frozenOptions !== undefined && (spec.options === undefined || exactDataProblem(spec.options, frozenOptions, "spec.options") !== undefined)) {
    invalid("the supplied factory changed the fixture options")
  }
  if (frozenMcpStatus !== undefined && (spec.mcpStatus === undefined || exactDataProblem(spec.mcpStatus, frozenMcpStatus, "spec.mcpStatus") !== undefined)) {
    invalid("the supplied factory changed the fixture mcpStatus")
  }
  assertReferenceMatch(result, reference, expectedOptions, expectedMcpStatus)
  if (canonical(FIXTURE_REFERENCE) !== canonical(reference)) invalid("the immutable fixture reference changed during creation")
  return result
}

/** The trusted programmatic fixture, consumable by the public conformance surface. */
export const pdfSyntheticFixture: SyntheticProviderFixture = createFixture()

/** True when the pinned manifest identity agrees with the fixture's independent reference. */
export const PDF_FIXTURE_PLUGIN_MATCHES_MANIFEST: boolean = manifest.plugin.name === FIXTURE_REFERENCE.plugin
