// Direct tests for the public PDF synthetic fixture module.
//
// They prove the trusted pinned fixture shape, immutable reference comparison before and after a separately loaded
// public factory runs, one-argument foreign factory support with caller-side observation of its hidden adapters and
// MCP tool declarations, opt-in newer-kit controls, exact positive inputs, deterministic permission ask answers,
// strict malformed-call refusal, the fail-closed synthetic network adapter, recursive descriptor and freeze checks,
// and that no generic provider mutation effect is fabricated for local filesystem writes. No generic conformance
// worker, real binary, provider, account, credential, model or production helper is involved.
import assert from "node:assert/strict"
import { appendFileSync, cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { after, test } from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"
import { isDeepStrictEqual } from "node:util"
import {
  isTrustedSyntheticFixture,
  syntheticProviderFixture,
  type SyntheticEffectInput,
  type SyntheticFetchRequest,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.ts"
import {
  FIXTURE_REFERENCE,
  PDF_FIXTURE_FIELD,
  PDF_FIXTURE_FIELD_VALUE,
  PDF_FIXTURE_INPUTS,
  PDF_FIXTURE_PLUGIN_MATCHES_MANIFEST,
  createFixture,
  pdfAnswerAsk,
  pdfFixtureFetch,
  pdfSyntheticFixture,
} from "./synthetic-fixture.ts"

type Json = Record<string, unknown>

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  const entries = Object.entries(value as Json)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(",")}}`
}

function deepFrozen(value: unknown): boolean {
  if (value === null) return true
  if (typeof value === "function") return Object.isFrozen(value)
  if (typeof value !== "object") return true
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

interface ObservedFixture {
  readonly serialized: Record<string, unknown>
  readonly adapters: {
    readonly fetch?: unknown
    readonly answerAsk?: unknown
    readonly mcpCall?: unknown
  }
}

interface SeparateContract {
  readonly syntheticProviderFixture: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture
  readonly isTrustedSyntheticFixture: (value: unknown) => boolean
  readonly observeRealFixture?: (fixture: unknown) => ObservedFixture
  readonly syntheticFixtureSpec?: (fixture: unknown) => SyntheticProviderFixtureSpec | undefined
}

const scratch = mkdtempSync(join(tmpdir(), "pdf-fixture-contract-"))
after(() => rmSync(scratch, { recursive: true, force: true }))
const loadedContracts = new Map<string, Promise<SeparateContract>>()

/**
 * Copy the exact public contract distribution into a disposable directory. The instrumented copy adds one test-only
 * export to its own chunk so the matching module can report the hidden adapters behind its private WeakMap; no
 * shared dependency, production export or trust marker changes.
 */
async function loadSeparateContract(name: string, instrument: boolean): Promise<SeparateContract> {
  const cached = loadedContracts.get(name)
  if (cached !== undefined) return await cached
  const loading = (async (): Promise<SeparateContract> => {
    const sourceDist = dirname(fileURLToPath(import.meta.resolve("@we-the-rebel-alliance/plugin-contract/conformance")))
    const directory = join(scratch, name)
    cpSync(sourceDist, directory, { recursive: true })
    const chunks = join(directory, "chunks")
    const entries = readdirSync(chunks)
      .filter((file) => file.endsWith(".js"))
      .map((file) => join(chunks, file))
      .filter((file) => readFileSync(file, "utf8").includes("function serializeSyntheticFixture("))
    assert.equal(entries.length, 1, "the pinned contract exposes one synthetic fixture chunk")
    const entry = entries[0]
    assert.ok(entry !== undefined)
    if (instrument) {
      appendFileSync(entry, "\nexport { serializeSyntheticFixture as observeRealFixture, syntheticFixtureSpec as observeFixtureSpec };\n")
    }
    const mod = (await import(pathToFileURL(join(directory, "conformance.js")).href)) as SeparateContract
    assert.notEqual(mod.syntheticProviderFixture, syntheticProviderFixture, "the copied factory is a separate module instance")
    if (!instrument) return mod
    const observer = (await import(pathToFileURL(entry).href)) as {
      readonly observeRealFixture: NonNullable<SeparateContract["observeRealFixture"]>
      readonly observeFixtureSpec: NonNullable<SeparateContract["syntheticFixtureSpec"]>
    }
    return { ...mod, observeRealFixture: observer.observeRealFixture, syntheticFixtureSpec: observer.observeFixtureSpec }
  })()
  loadedContracts.set(name, loading)
  return await loading
}

const REFERENCE_FIELDS = {
  plugin: FIXTURE_REFERENCE.plugin,
  accounts: FIXTURE_REFERENCE.accounts,
  state: FIXTURE_REFERENCE.state,
  inputs: FIXTURE_REFERENCE.inputs,
  expectedEffects: FIXTURE_REFERENCE.expectedEffects,
}

const COMMIT_RESOURCES: Readonly<Record<string, readonly string[]>> = {
  "pdf.render": ["default:pdf.render", "default:file.read", "default:file.write"],
  "pdf.transform": ["default:pdf.transform", "default:file.read", "default:file.write"],
  "pdf.export": ["default:pdf.export", "default:file.read", "default:file.write"],
  "pdf.annotate": ["default:pdf.annotate", "default:file.read", "default:file.write"],
  "pdf.form": ["default:pdf.form", "default:file.read", "default:file.write"],
  "pdf.redact": ["default:pdf.redact", "default:file.read", "default:file.write"],
}

function contextFor(state: Json, effects: SyntheticEffectInput[]): SyntheticProviderContext {
  return {
    state,
    credentials: {},
    recordEffect(input) {
      effects.push(input)
    },
  }
}

function requestOf(overrides: Partial<SyntheticFetchRequest> = {}): SyntheticFetchRequest {
  return {
    url: "https://example.invalid/synthetic-pdf-download",
    method: "GET",
    headers: {},
    body: "",
    json: null,
    ...overrides,
  }
}

function assertSpecIntact(spec: SyntheticProviderFixtureSpec, reference: Json, label: string): void {
  assert.equal(spec.plugin, reference.plugin, `${label}: plugin`)
  assert.equal(canonical(spec.accounts ?? []), canonical(reference.accounts), `${label}: accounts`)
  assert.equal(canonical(spec.state), canonical(reference.state), `${label}: state`)
  assert.equal(canonical(spec.inputs), canonical(reference.inputs), `${label}: inputs`)
  assert.equal(canonical(spec.expectedEffects ?? {}), canonical(reference.expectedEffects), `${label}: effects`)
  assert.equal(spec.answerAsk, pdfAnswerAsk, `${label}: answerAsk identity`)
  assert.equal((spec as unknown as { readonly fetch?: unknown }).fetch, pdfFixtureFetch, `${label}: fetch identity`)
  assert.equal(Object.hasOwn(spec as unknown as Json, "mcp"), false, `${label}: no undeclared MCP`)
  assert.equal(Object.hasOwn(spec as unknown as Json, "uncertain"), false, `${label}: no uncertainty`)
  assert.equal(deepFrozen(spec), true, `${label}: spec stays frozen`)
}

/** Caller-side validation of the hidden adapters and MCP declarations through the matching module's observer. */
function validateObservedFixture(fixture: unknown, contract: SeparateContract, label: string): ObservedFixture {
  if (contract.isTrustedSyntheticFixture(fixture) !== true) throw new Error(`${label}: matching module does not trust the fixture owner`)
  const observation = contract.observeRealFixture?.(fixture)
  if (observation === undefined) throw new Error(`${label}: matching module observer returned nothing`)
  const { serialized, adapters } = observation
  const expectedKeys = [
    "accounts",
    "expectedEffects",
    "hasAnswerAsk",
    "hasFetch",
    "hasMcp",
    "hasMcpCall",
    "inputs",
    "mcpTools",
    "plugin",
    "state",
  ]
  const serializedKeys = Reflect.ownKeys(serialized)
  if (serializedKeys.some((key) => typeof key !== "string")) throw new Error(`${label}: serialized fixture carries a symbol field`)
  if (!isDeepStrictEqual([...serializedKeys].sort(), expectedKeys)) {
    throw new Error(`${label}: serialized fixture keys ${JSON.stringify(serializedKeys)} differ from ${JSON.stringify(expectedKeys)}`)
  }
  const fields = {
    plugin: serialized.plugin,
    accounts: serialized.accounts,
    state: serialized.state,
    inputs: serialized.inputs,
    expectedEffects: serialized.expectedEffects,
  }
  if (!isDeepStrictEqual(fields, REFERENCE_FIELDS)) throw new Error(`${label}: serialized fixture data differs from the reference`)
  if (serialized.hasFetch !== true || serialized.hasAnswerAsk !== true) throw new Error(`${label}: required callbacks missing`)
  if (serialized.hasMcp !== false || serialized.hasMcpCall !== false) throw new Error(`${label}: undeclared MCP backend present`)
  if (!Array.isArray(serialized.mcpTools) || serialized.mcpTools.length !== 0) {
    throw new Error(`${label}: undeclared MCP tools ${JSON.stringify(serialized.mcpTools)}`)
  }
  if (!isDeepStrictEqual(Object.keys(adapters).sort(), ["answerAsk", "fetch"])) {
    throw new Error(`${label}: unexpected returned adapters ${JSON.stringify(Object.keys(adapters))}`)
  }
  if (adapters.answerAsk !== pdfAnswerAsk) throw new Error(`${label}: answerAsk adapter was substituted`)
  if (adapters.fetch !== pdfFixtureFetch) throw new Error(`${label}: fetch adapter was substituted`)
  if (adapters.mcpCall !== undefined) throw new Error(`${label}: undeclared mcpCall adapter was substituted`)
  const spec = contract.syntheticFixtureSpec?.(fixture)
  if (spec !== undefined) {
    if (!isDeepStrictEqual(
      { plugin: spec.plugin, accounts: spec.accounts ?? [], state: spec.state ?? {}, inputs: spec.inputs ?? {}, expectedEffects: spec.expectedEffects ?? {} },
      REFERENCE_FIELDS,
    )) {
      throw new Error(`${label}: observed canonical spec differs from the reference`)
    }
    if (spec.answerAsk !== pdfAnswerAsk || (spec as unknown as { readonly fetch?: unknown }).fetch !== pdfFixtureFetch) {
      throw new Error(`${label}: observed spec callbacks differ from the original references`)
    }
    if (Object.hasOwn(spec as unknown as Json, "mcp") || Object.hasOwn(spec as unknown as Json, "uncertain")) {
      throw new Error(`${label}: observed spec added undeclared MCP or uncertainty`)
    }
  }
  return observation
}

function exerciseObservedCallbacks(observation: ObservedFixture): void {
  const answerAsk = observation.adapters.answerAsk as (ask: {
    readonly action: string
    readonly resources: readonly string[]
    readonly probe: string
  }) => string
  assert.equal(answerAsk({ action: "pdf.redact", resources: COMMIT_RESOURCES["pdf.redact"] as readonly string[], probe: "refusal" }), "deny")
  assert.equal(answerAsk({ action: "pdf.redact", resources: COMMIT_RESOURCES["pdf.redact"] as readonly string[], probe: "approval" }), "approve")
  const fetchAdapter = observation.adapters.fetch as (request: SyntheticFetchRequest, context: SyntheticProviderContext) => unknown
  const state = {}
  const before = clone(state)
  const effects: SyntheticEffectInput[] = []
  const context = contextFor(state, effects)
  const request = requestOf()
  const frozenRequest = clone(request)
  assert.throws(() => fetchAdapter(request, context), /UNAVAILABLE/u)
  assert.deepEqual(request, frozenRequest)
  assert.deepEqual(state, before)
  assert.deepEqual(effects, [])
}

test("the PDF fixture captures an immutable reference before invoking a separately loaded public factory", async () => {
  const referenceBefore = clone(FIXTURE_REFERENCE)
  assert.equal(Object.isFrozen(FIXTURE_REFERENCE), true)
  assert.equal(Object.isFrozen(FIXTURE_REFERENCE.state), true)
  assert.equal(Object.isFrozen(FIXTURE_REFERENCE.inputs), true)
  assert.equal(Object.isFrozen(FIXTURE_REFERENCE.inputs.plan_redact), true)
  assert.equal(Object.isFrozen(FIXTURE_REFERENCE.expectedEffects), true)
  assert.equal(Object.isFrozen(FIXTURE_REFERENCE.accounts), true)

  const clean = await loadSeparateContract("clean", false)
  assert.notEqual(clean.syntheticProviderFixture, syntheticProviderFixture, "the copied factory is a separate module instance")
  let calls = 0
  let capturedSpec: SyntheticProviderFixtureSpec | undefined
  const fixture = createFixture(
    (spec) => {
      calls += 1
      capturedSpec = spec
      return clean.syntheticProviderFixture(spec)
    },
  )
  assert.equal(calls, 1)
  assert.equal(clean.isTrustedSyntheticFixture(fixture), true, "the separate public kit trusts its own fixture")
  assert.equal(isTrustedSyntheticFixture(fixture), false, "the fixture came from an actual second module instance")
  assert.equal(fixture.plugin, referenceBefore.plugin)
  assert.equal(fixture.plugin, "pdf")
  assert.equal(PDF_FIXTURE_PLUGIN_MATCHES_MANIFEST, true)
  assert.equal(manifest.plugin.name, "pdf")
  assert.deepEqual(fixture.accounts, [])
  assert.deepEqual(fixture.state, {})
  assert.deepEqual(fixture.inputs, referenceBefore.inputs)
  assert.deepEqual(fixture.expectedEffects, {})
  assert.equal(deepFrozen(fixture), true)
  assert.ok(capturedSpec !== undefined)
  assert.equal(deepFrozen(capturedSpec), true)
  assert.equal(Object.isFrozen(capturedSpec.answerAsk), true)
  assert.equal(Object.isFrozen(capturedSpec.fetch), true)
  assert.equal(capturedSpec.answerAsk, pdfAnswerAsk)
  assert.equal(capturedSpec.fetch, pdfFixtureFetch)
  assert.deepEqual(capturedSpec.accounts, [])
  assert.equal(canonical(FIXTURE_REFERENCE), canonical(referenceBefore), "the immutable reference did not change")
  assert.equal(isDeepStrictEqual(clone(createFixture()), clone(fixture)), true)
  assert.equal(isTrustedSyntheticFixture(createFixture()), true)
})

test("accepts a genuinely separate public factory with one argument and observes its actual adapters and MCP declarations", async () => {
  const clean = await loadSeparateContract("clean", false)
  const observed = await loadSeparateContract("observed", true)
  for (const [name, contract] of [["clean", clean], ["observed", observed]] as const) {
    const fixture = createFixture(contract.syntheticProviderFixture)
    assert.equal(contract.isTrustedSyntheticFixture(fixture), true, `${name} trusts its own fixture`)
    assert.equal(isTrustedSyntheticFixture(fixture), false, `${name} is a separate module instance`)
    assert.equal(deepFrozen(fixture), true, `${name} fixture is recursively frozen`)
    assert.equal(fixture.plugin, "pdf")
    assert.deepEqual(fixture.accounts, [])
    assert.deepEqual(fixture.state, {})
    assert.deepEqual(fixture.inputs, FIXTURE_REFERENCE.inputs)
    assert.deepEqual(fixture.expectedEffects, {})
    assert.equal(canonical(fixture), canonical(clone(pdfSyntheticFixture)))
  }
  const observedFixture = createFixture(observed.syntheticProviderFixture)
  const observation = validateObservedFixture(observedFixture, observed, "observed fixture")
  assert.equal(canonical(observedFixture), canonical(clone(pdfSyntheticFixture)))
  exerciseObservedCallbacks(observation)
  assert.equal(observed.syntheticFixtureSpec?.(observedFixture) !== undefined, true)
})

test("the default fixture declares account-free empty state and no fabricated provider effects", () => {
  const fixture = createFixture()
  assert.equal(isTrustedSyntheticFixture(fixture), true)
  assert.equal(fixture.kind, "synthetic-provider-fixture")
  assert.equal(fixture.plugin, manifest.plugin.name)
  assert.equal(Object.hasOwn(manifest, "accounts"), false)
  assert.deepEqual(fixture.accounts, [])
  assert.deepEqual(fixture.state, {})
  assert.deepEqual(fixture.expectedEffects, {})
  assert.equal(canonical(fixture.inputs), canonical(FIXTURE_REFERENCE.inputs))
  assert.equal(canonical(pdfSyntheticFixture), canonical(fixture))
  assert.equal(deepFrozen(fixture), true)
  assert.deepEqual(Object.keys(fixture.inputs).sort(), [
    "diff",
    "info",
    "plan_annotate",
    "plan_export",
    "plan_form",
    "plan_redact",
    "plan_render",
    "plan_transform",
    "search",
    "status",
    "text",
  ])
  for (const action of manifest.actions) {
    assert.ok(fixture.inputs[action.preview] !== undefined, `missing positive input for ${action.preview}`)
    assert.equal(Object.hasOwn(fixture.inputs, action.commit), false, `commit ${action.commit} takes only planId`)
  }
  assert.equal(fixture.inputs.plan_form?.fields !== undefined, true)
  assert.deepEqual(fixture.inputs.plan_form?.fields, { [PDF_FIXTURE_FIELD]: PDF_FIXTURE_FIELD_VALUE })
  const serialized = JSON.stringify(fixture.inputs)
  assert.equal(serialized.includes("account"), false)
  assert.equal(serialized.includes("synthetic-"), false)
  assert.equal(serialized.includes("/tmp/"), false)
})

test("freezes the complete spec including callbacks and controls before factory invocation", async () => {
  const clean = await loadSeparateContract("controls", false)
  const options = { binaryPath: "/synthetic/bin/darkline", timeoutMs: 1_000 }
  const mcpStatus = { "pdf-fixture": { status: "connected" as const } }
  let captured: SyntheticProviderFixtureSpec | undefined
  let produced: SyntheticProviderFixture | undefined
  const injected = createFixture(
    (spec) => {
      captured = spec
      assert.equal(deepFrozen(spec), true)
      assert.equal(Object.isFrozen(spec.answerAsk), true)
      assert.equal(Object.isFrozen(spec.fetch), true)
      produced = clean.syntheticProviderFixture(spec)
      return produced
    },
    { options, mcpStatus },
  )
  assert.ok(captured !== undefined)
  assert.ok(produced !== undefined)
  assert.equal(injected, produced)
  assert.equal(clean.isTrustedSyntheticFixture(injected), true)
  assert.equal(isTrustedSyntheticFixture(injected), false)
  assert.deepEqual((captured as unknown as { readonly options?: unknown }).options, options)
  assert.deepEqual((captured as unknown as { readonly mcpStatus?: unknown }).mcpStatus, mcpStatus)
  assert.equal(deepFrozen((captured as unknown as { readonly options?: unknown }).options), true)
  assert.equal(deepFrozen((captured as unknown as { readonly mcpStatus?: unknown }).mcpStatus), true)
  assert.deepEqual(captured.accounts, [])
  options.binaryPath = "/changed/later"
  ;(mcpStatus["pdf-fixture"] as { status: string }).status = "failed"
  assert.deepEqual((captured as unknown as { readonly options?: { readonly binaryPath?: string } }).options?.binaryPath, "/synthetic/bin/darkline")
  assert.deepEqual((captured as unknown as { readonly mcpStatus?: unknown }).mcpStatus, { "pdf-fixture": { status: "connected" } })

  let baselineSpec: SyntheticProviderFixtureSpec | undefined
  const baseline = createFixture((spec) => {
    baselineSpec = spec
    return clean.syntheticProviderFixture(spec)
  })
  assert.equal(clean.isTrustedSyntheticFixture(baseline), true)
  assert.equal(Object.hasOwn(baselineSpec as unknown as Json, "options"), false)
  assert.equal(Object.hasOwn(baselineSpec as unknown as Json, "mcpStatus"), false)
  assert.equal(deepFrozen(baselineSpec), true)
  assert.deepEqual(Object.keys(baselineSpec ?? {}).sort(), ["accounts", "answerAsk", "expectedEffects", "fetch", "inputs", "plugin", "state"])

  let overloadedSpec: SyntheticProviderFixtureSpec | undefined
  const overloaded = createFixture({
    options: { binaryPath: "/synthetic/overload/darkline" },
  })
  assert.equal(isTrustedSyntheticFixture(overloaded), true)
  const overloadedCaptured = createFixture(
    (spec) => {
      overloadedSpec = spec
      return clean.syntheticProviderFixture(spec)
    },
    { options: { binaryPath: "/synthetic/overload/darkline" } },
  )
  assert.equal(clean.isTrustedSyntheticFixture(overloadedCaptured), true)
  assert.deepEqual((overloadedSpec as unknown as { readonly options?: unknown }).options, { binaryPath: "/synthetic/overload/darkline" })

  const invalidControls: readonly { readonly label: string; readonly make: () => unknown }[] = [
    { label: "null controls", make: () => createFixture(null as never) },
    { label: "array controls", make: () => createFixture([] as never) },
    { label: "unknown control key", make: () => createFixture({ permission: { allow: "*" } } as never) },
    { label: "null options", make: () => createFixture({ options: null as never }) },
    { label: "array options", make: () => createFixture({ options: [] as never }) },
    { label: "access option", make: () => createFixture({ options: { access: "all" } }) },
    { label: "accounts option", make: () => createFixture({ options: { accounts: {} } }) },
    { label: "allowUntestedHost option", make: () => createFixture({ options: { allowUntestedHost: true } }) },
    { label: "execution option", make: () => createFixture({ options: { execution: {} } }) },
    { label: "nested reserved option", make: () => createFixture({ options: { nested: { accounts: {} } } }) },
    { label: "function option", make: () => createFixture({ options: { binaryPath: () => undefined } as never }) },
    { label: "null mcpStatus", make: () => createFixture({ mcpStatus: null as never }) },
    { label: "array mcpStatus", make: () => createFixture({ mcpStatus: [] as never }) },
    { label: "invalid mcp status", make: () => createFixture({ mcpStatus: { "pdf-fixture": { status: "broken" } } as never }) },
    { label: "failed mcp status without error", make: () => createFixture({ mcpStatus: { "pdf-fixture": { status: "failed" } } as never }) },
    { label: "failed mcp status with extra field", make: () => createFixture({ mcpStatus: { "pdf-fixture": { status: "failed", error: "synthetic", extra: true } } as never }) },
    { label: "connected mcp status with extra field", make: () => createFixture({ mcpStatus: { "pdf-fixture": { status: "connected", error: "synthetic" } } as never }) },
  ]
  for (const item of invalidControls) {
    assert.throws(() => item.make(), /SYNTHETIC_FIXTURE_INVALID/u, item.label)
  }
})

test("rejects malformed, mutable, accessor, substituted and foreign-factory hidden substitutions with original spec intact", async () => {
  const clean = await loadSeparateContract("clean", false)
  const observed = await loadSeparateContract("observed", true)
  const now = { ...REFERENCE_FIELDS }
  const localFaults: readonly { readonly label: string; readonly mutate: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixtureSpec }[] = [
    { label: "identity", mutate: (spec) => ({ ...spec, plugin: "wrong-fixture-name" }) },
    { label: "state", mutate: (spec) => ({ ...spec, state: { ...spec.state, unexpected: true } }) },
    { label: "inputs", mutate: (spec) => ({ ...spec, inputs: { ...spec.inputs, extra_method: {} } }) },
    { label: "uncertain", mutate: (spec) => ({ ...spec, uncertain: { method: "unexpected_method" } } as SyntheticProviderFixtureSpec) },
    { label: "accounts", mutate: (spec) => ({ ...spec, accounts: [{ alias: "unrelated" }] }) },
    { label: "answerAsk", mutate: (spec) => ({ ...spec, answerAsk: () => "approve" }) },
    { label: "fetch", mutate: (spec) => ({ ...spec, fetch: () => ({ status: 200, body: {} }) }) },
    { label: "mcp", mutate: (spec) => ({ ...spec, mcp: { tools: [], call: () => null } }) },
    { label: "ownership local wrapper", mutate: (spec) => spec },
  ]
  for (const trial of localFaults) {
    let called = 0
    let produced: SyntheticProviderFixture | undefined
    let specSeen: SyntheticProviderFixtureSpec | undefined
    assert.throws(
      () =>
        createFixture((spec) => {
          called += 1
          specSeen = spec
          produced = syntheticProviderFixture(trial.mutate(spec))
          return produced
        }),
      /SYNTHETIC_FIXTURE_INVALID|SYNTHETIC_FIXTURE_UNTRUSTED/u,
      trial.label,
    )
    assert.equal(called, 1, `${trial.label}: factory called once`)
    assert.equal(isTrustedSyntheticFixture(produced), true, `${trial.label}: produced malformed trusted fixture`)
    assert.ok(specSeen !== undefined)
    assertSpecIntact(specSeen as SyntheticProviderFixtureSpec, now, `${trial.label} original spec`)
  }

  const plainFault = (make: (base: Json) => Json) =>
    ((spec: SyntheticProviderFixtureSpec) => {
      const base = { ...syntheticProviderFixture(spec) } as Json
      return Object.freeze(make(base)) as unknown as SyntheticProviderFixture
    }) as never
  const plainCases: readonly { readonly label: string; readonly action: () => unknown; readonly pattern: RegExp }[] = [
    {
      label: "null accounts",
      action: () => createFixture(plainFault((base) => ({ ...base, accounts: null }))),
      pattern: /SYNTHETIC_FIXTURE_INVALID/u,
    },
    {
      label: "hidden uncertain",
      action: () =>
        createFixture(
          ((spec: SyntheticProviderFixtureSpec) => {
            const copy = { ...syntheticProviderFixture(spec) }
            Object.defineProperty(copy, "uncertain", { value: Object.freeze({ method: "extra" }) })
            return Object.freeze(copy) as SyntheticProviderFixture
          }) as never,
        ),
      pattern: /SYNTHETIC_FIXTURE_INVALID/u,
    },
    {
      label: "extra field",
      action: () => createFixture(plainFault((base) => ({ ...base, extra: null }))),
      pattern: /SYNTHETIC_FIXTURE_INVALID/u,
    },
    {
      label: "hidden symbol",
      action: () =>
        createFixture(
          ((spec: SyntheticProviderFixtureSpec) => {
            const copy = { ...syntheticProviderFixture(spec) }
            Object.defineProperty(copy, Symbol("extra"), { value: true })
            return Object.freeze(copy) as SyntheticProviderFixture
          }) as never,
        ),
      pattern: /SYNTHETIC_FIXTURE_INVALID/u,
    },
    {
      label: "accessor identity",
      action: () =>
        createFixture(
          ((spec: SyntheticProviderFixtureSpec) => {
            const copy = { ...syntheticProviderFixture(spec) }
            Object.defineProperty(copy, "plugin", { enumerable: true, get: () => "pdf" })
            return Object.freeze(copy) as SyntheticProviderFixture
          }) as never,
        ),
      pattern: /SYNTHETIC_FIXTURE_INVALID/u,
    },
    {
      label: "accessor nested input",
      action: () =>
        createFixture(
          ((spec: SyntheticProviderFixtureSpec) => {
            const base = syntheticProviderFixture(spec)
            const planRender: Record<string, unknown> = { ...base.inputs.plan_render }
            Object.defineProperty(planRender, "file", { enumerable: true, get: () => "fixture.pdf" })
            const copy = { ...base, inputs: Object.freeze({ ...base.inputs, plan_render: Object.freeze(planRender) }) }
            return Object.freeze(copy) as SyntheticProviderFixture
          }) as never,
        ),
      pattern: /SYNTHETIC_FIXTURE_INVALID|SYNTHETIC_FIXTURE_UNTRUSTED/u,
    },
    {
      label: "mutable nested inputs",
      action: () =>
        createFixture(
          ((spec: SyntheticProviderFixtureSpec) => {
            const base = syntheticProviderFixture(spec)
            const copy = {
              ...base,
              inputs: { ...base.inputs, plan_render: { ...base.inputs.plan_render } },
            }
            return Object.freeze(copy) as SyntheticProviderFixture
          }) as never,
        ),
      pattern: /SYNTHETIC_FIXTURE_UNTRUSTED/u,
    },
    {
      label: "mutable top level",
      action: () =>
        createFixture((((spec: SyntheticProviderFixtureSpec) => ({ ...syntheticProviderFixture(spec) })) as never)),
      pattern: /SYNTHETIC_FIXTURE_UNTRUSTED/u,
    },
    {
      label: "frozen sparse accounts",
      action: () =>
        createFixture(
          ((spec: SyntheticProviderFixtureSpec) => {
            const base = syntheticProviderFixture(spec)
            const accounts = Object.freeze(new Array(1)) as unknown[]
            return Object.freeze({ ...base, accounts }) as unknown as SyntheticProviderFixture
          }) as never,
        ),
      pattern: /SYNTHETIC_FIXTURE_INVALID/u,
    },
    {
      label: "frozen accounts extra enumerable property",
      action: () =>
        createFixture(
          ((spec: SyntheticProviderFixtureSpec) => {
            const base = syntheticProviderFixture(spec)
            const accounts = Object.freeze(Object.assign([] as unknown[], { extra: true }))
            return Object.freeze({ ...base, accounts }) as unknown as SyntheticProviderFixture
          }) as never,
        ),
      pattern: /SYNTHETIC_FIXTURE_INVALID/u,
    },
    {
      label: "frozen accounts extra hidden property",
      action: () =>
        createFixture(
          ((spec: SyntheticProviderFixtureSpec) => {
            const base = syntheticProviderFixture(spec)
            const accounts = [] as unknown[]
            Object.defineProperty(accounts, "hidden", { value: true, enumerable: false })
            Object.freeze(accounts)
            return Object.freeze({ ...base, accounts }) as unknown as SyntheticProviderFixture
          }) as never,
        ),
      pattern: /SYNTHETIC_FIXTURE_INVALID/u,
    },
    {
      label: "frozen nested sparse input array",
      action: () =>
        createFixture(
          ((spec: SyntheticProviderFixtureSpec) => {
            const base = syntheticProviderFixture(spec)
            const files = Object.freeze(new Array(1)) as unknown[]
            const planTransform = Object.freeze({ ...base.inputs.plan_transform, files })
            const inputs = Object.freeze({ ...base.inputs, plan_transform: planTransform })
            return Object.freeze({ ...base, inputs }) as unknown as SyntheticProviderFixture
          }) as never,
        ),
      pattern: /SYNTHETIC_FIXTURE_INVALID/u,
    },
    {
      label: "unexpected options",
      action: () =>
        createFixture(plainFault((base) => ({ ...base, options: Object.freeze({ binaryPath: "/other" }) }))),
      pattern: /SYNTHETIC_FIXTURE_INVALID/u,
    },
    {
      label: "unexpected mcpStatus",
      action: () =>
        createFixture(plainFault((base) => ({ ...base, mcpStatus: Object.freeze({ work: Object.freeze({ status: "connected" }) }) }))),
      pattern: /SYNTHETIC_FIXTURE_INVALID/u,
    },
    {
      label: "wrong kind",
      action: () => createFixture(() => Object.freeze({ kind: "wrong", plugin: "pdf" }) as never),
      pattern: /SYNTHETIC_FIXTURE_INVALID/u,
    },
    { label: "non-function factory", action: () => createFixture("not-a-factory" as never), pattern: /SYNTHETIC_FIXTURE_INVALID/u },
  ]
  for (const item of plainCases) {
    assert.throws(item.action, item.pattern, item.label)
  }

  // A genuinely separate factory can return a trusted foreign fixture with hidden substitutions the public fixture
  // object cannot expose. The matching module's caller-side observer must reject each substitution even though the
  // original spec stayed intact.
  const hiddenFaults: readonly {
    readonly label: string
    readonly mutate: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixtureSpec
    readonly pattern: RegExp
  }[] = [
    {
      label: "foreign unconditional approval callback",
      mutate: (spec) => ({ ...spec, answerAsk: () => "approve" }),
      pattern: /answerAsk adapter was substituted/u,
    },
    {
      label: "foreign network fetch callback",
      mutate: (spec) => ({ ...spec, fetch: () => ({ status: 200, body: {} }) }),
      pattern: /fetch adapter was substituted/u,
    },
    {
      label: "foreign undeclared MCP tool",
      mutate: (spec) => ({ ...spec, mcp: { tools: [{ name: "unexpected_tool", mutating: false }], call: () => null } }),
      pattern: /MCP backend present|undeclared MCP tools/u,
    },
  ]
  for (const trial of hiddenFaults) {
    let called = 0
    let specSeen: SyntheticProviderFixtureSpec | undefined
    const fixture = createFixture((spec) => {
      called += 1
      specSeen = spec
      return observed.syntheticProviderFixture(trial.mutate(spec))
    })
    assert.equal(called, 1, `${trial.label}: factory called once`)
    assert.equal(observed.isTrustedSyntheticFixture(fixture), true, `${trial.label}: foreign module trusts it`)
    assert.equal(isTrustedSyntheticFixture(fixture), false, `${trial.label}: local module does not own it`)
    assertSpecIntact(specSeen as SyntheticProviderFixtureSpec, now, `${trial.label} original spec`)
    assert.throws(() => validateObservedFixture(fixture, observed, trial.label), trial.pattern)
  }

  // Uncertainty is part of the public fixture object, so the caller-side reference check rejects it without
  // inspecting inaccessible adapters.
  let called = 0
  let specSeen: SyntheticProviderFixtureSpec | undefined
  const producedUncertain = observed.syntheticProviderFixture({
    plugin: FIXTURE_REFERENCE.plugin,
    accounts: clone(FIXTURE_REFERENCE.accounts),
    state: clone(FIXTURE_REFERENCE.state),
    inputs: clone(FIXTURE_REFERENCE.inputs),
    expectedEffects: clone(FIXTURE_REFERENCE.expectedEffects),
    uncertain: { method: "unexpected_method" },
  })
  assert.throws(
    () =>
      createFixture((spec) => {
        called += 1
        specSeen = spec
        return observed.syntheticProviderFixture({ ...spec, uncertain: { method: "unexpected_method" } })
      }),
    /SYNTHETIC_FIXTURE_INVALID/u,
  )
  assert.equal(called, 1)
  assert.ok(specSeen !== undefined)
  assertSpecIntact(specSeen as SyntheticProviderFixtureSpec, now, "foreign uncertainty original spec")
  assert.throws(() => validateObservedFixture(producedUncertain, observed, "direct foreign uncertainty"), /serialized fixture keys/u)

  // Ownership checks: a fixture from one module is not trusted by another module's verifier or observer.
  const cleanFixture = createFixture(clean.syntheticProviderFixture)
  const observedFixture = createFixture(observed.syntheticProviderFixture)
  assert.equal(clean.isTrustedSyntheticFixture(observedFixture), false)
  assert.equal(observed.isTrustedSyntheticFixture(cleanFixture), false)
  assert.equal(isTrustedSyntheticFixture(observedFixture), false)
  assert.throws(() => validateObservedFixture(cleanFixture, observed, "cross-owner fixture"), /matching module does not trust/u)
  assert.equal(validateObservedFixture(observedFixture, observed, "owned foreign fixture").serialized.plugin, "pdf")
  assert.throws(() => createFixture(observed.syntheticProviderFixture, {}, () => false), /SYNTHETIC_FIXTURE_UNTRUSTED/u)
  const explicit = createFixture(observed.syntheticProviderFixture, {}, observed.isTrustedSyntheticFixture)
  assert.equal(observed.isTrustedSyntheticFixture(explicit), true)
  assert.equal(createFixture().plugin, "pdf")
})

test("compares options and mcpStatus only with the immutable pre-factory expectation", () => {
  const options = { binaryPath: "/original/bin" }
  const mcpStatus = { "pdf-fixture": { status: "connected" as const } }
  let specSeen: SyntheticProviderFixtureSpec | undefined
  assert.throws(
    () =>
      createFixture(
        (spec) => {
          specSeen = spec
          options.binaryPath = "/substituted/bin"
          ;(mcpStatus["pdf-fixture"] as { status: string }).status = "disabled"
          const base = syntheticProviderFixture(spec)
          return Object.freeze({
            ...base,
            options: Object.freeze({ binaryPath: "/substituted/bin" }),
            mcpStatus: Object.freeze({ "pdf-fixture": Object.freeze({ status: "disabled" }) }),
          }) as unknown as SyntheticProviderFixture
        },
        { options, mcpStatus },
      ),
    /SYNTHETIC_FIXTURE_INVALID/u,
  )
  assert.ok(specSeen !== undefined)
  assert.deepEqual((specSeen as unknown as { readonly options?: unknown }).options, { binaryPath: "/original/bin" })
  assert.deepEqual((specSeen as unknown as { readonly mcpStatus?: unknown }).mcpStatus, {
    "pdf-fixture": { status: "connected" },
  })

  // The same external mutation does not reject a result that still matches the immutable pre-factory expectation.
  const options2 = { binaryPath: "/original/bin" }
  const mcpStatus2 = { "pdf-fixture": { status: "connected" as const } }
  let specSeen2: SyntheticProviderFixtureSpec | undefined
  const accepted = createFixture(
    (spec) => {
      specSeen2 = spec
      options2.binaryPath = "/substituted/bin"
      ;(mcpStatus2["pdf-fixture"] as { status: string }).status = "disabled"
      const base = syntheticProviderFixture(spec)
      return Object.freeze({
        ...base,
        options: Object.freeze({ binaryPath: "/original/bin" }),
        mcpStatus: Object.freeze({ "pdf-fixture": Object.freeze({ status: "connected" }) }),
      }) as unknown as SyntheticProviderFixture
    },
    { options: options2, mcpStatus: mcpStatus2 },
  )
  assert.equal(accepted.plugin, "pdf")
  assert.equal(isTrustedSyntheticFixture(accepted), false)
  assert.ok(specSeen2 !== undefined)
  assert.deepEqual((specSeen2 as unknown as { readonly options?: unknown }).options, { binaryPath: "/original/bin" })
  assert.deepEqual((specSeen2 as unknown as { readonly mcpStatus?: unknown }).mcpStatus, {
    "pdf-fixture": { status: "connected" },
  })
})

test("permission asks require the declared method and default-account resources", () => {
  for (const [action, resources] of Object.entries(COMMIT_RESOURCES)) {
    assert.equal(pdfAnswerAsk({ action, resources, probe: "refusal" }), "deny")
    for (const probe of ["normal", "approval", "repeat", "uncertain"] as const) {
      assert.equal(pdfAnswerAsk({ action, resources, probe }), "approve")
    }
  }
  assert.equal(pdfAnswerAsk({ action: "pdf.plan_render", resources: ["default:pdf.read", "default:file.read"], probe: "approval" }), "approve")
  assert.equal(pdfAnswerAsk({ action: "pdf.status", resources: ["default:pdf.status"], probe: "approval" }), "approve")
  const before = { action: "pdf.render", resources: [...(COMMIT_RESOURCES["pdf.render"] as string[])], probe: "refusal" }
  pdfAnswerAsk(before as never)
  assert.deepEqual(before.resources, COMMIT_RESOURCES["pdf.render"])

  const invalid: readonly unknown[] = [
    null,
    {},
    { action: "other.render", resources: ["default:other.render"], probe: "approval" },
    { action: "pdf.not_a_method", resources: ["default:pdf.not_a_method"], probe: "approval" },
    { action: "pdf.render", resources: ["work:pdf.render", "work:file.read", "work:file.write"], probe: "approval" },
    { action: "pdf.render", resources: ["default:pdf.redact", "default:file.read", "default:file.write"], probe: "approval" },
    { action: "pdf.render", resources: ["default:pdf.render"], probe: "approval" },
    { action: "pdf.render", resources: "not-a-list", probe: "approval" },
    { action: "pdf.render", resources: ["default:pdf.render", "default:file.read", 1], probe: "approval" },
    { action: "pdf.render", resources: COMMIT_RESOURCES["pdf.render"], probe: "bogus" },
    { action: "pdf.render", resources: COMMIT_RESOURCES["pdf.render"], probe: "refusal", extra: true },
    { action: "pdf.render", resources: COMMIT_RESOURCES["pdf.render"], probe: "refusal", account: "work" },
  ]
  for (const ask of invalid) {
    assert.throws(() => pdfAnswerAsk(ask as never), /SYNTHETIC_FIXTURE_INVALID/u)
  }
})

test("the fail-closed synthetic network adapter rejects every request with no state or effect", () => {
  const state = {}
  const before = clone(state)
  const effects: SyntheticEffectInput[] = []
  const context = contextFor(state, effects)
  const requests = [
    requestOf(),
    requestOf({ method: "POST", url: "https://example.invalid/upload", body: "synthetic" }),
    requestOf({ method: "GET", url: "https://example.invalid/download" }),
  ]
  for (const request of requests) {
    const frozen = clone(request)
    assert.throws(() => pdfFixtureFetch(request, context), /UNAVAILABLE/u)
    assert.deepEqual(request, frozen)
    assert.deepEqual(state, before)
    assert.deepEqual(effects, [])
  }
  assert.deepEqual(state, before)
  assert.deepEqual(effects, [])
  const bad = [
    () => pdfFixtureFetch(null as never, context),
    () => pdfFixtureFetch([] as never, context),
    () => pdfFixtureFetch({ ...requestOf(), method: 1 } as never, context),
    () => pdfFixtureFetch({ ...requestOf(), method: "   " }, context),
    () => pdfFixtureFetch({ ...requestOf(), url: 1 } as never, context),
    () => pdfFixtureFetch({ ...requestOf(), url: "" }, context),
    () => pdfFixtureFetch(requestOf(), null as never),
    () => pdfFixtureFetch(requestOf(), { state, credentials: {} } as never),
    () => pdfFixtureFetch(requestOf(), { state: [], credentials: {}, recordEffect() {} } as never),
  ]
  for (const attempt of bad) assert.throws(attempt, /SYNTHETIC_FIXTURE_INVALID/u)
  assert.deepEqual(PDF_FIXTURE_INPUTS.status, {})
})
