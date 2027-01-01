// Direct tests for the public PDF synthetic fixture module.
//
// They prove the trusted fixture shape, immutable reference comparison before and after a separately loaded public
// factory runs, opt-in newer-kit controls, exact positive inputs for each read and preview, deterministic permission
// ask answers, strict malformed-call refusal, the fail-closed synthetic network adapter, and that no generic provider
// mutation effect is fabricated for local filesystem writes. No generic conformance worker, real binary, provider,
// account, credential, model or production helper is involved.
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"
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

/** Load the contract's own chunk file under a query string to obtain a genuinely separate public module instance. */
async function separateContractFactory(): Promise<{
  readonly syntheticProviderFixture: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture
  readonly isTrustedSyntheticFixture: (value: unknown) => boolean
}> {
  const resolved = import.meta.resolve("@we-the-rebel-alliance/plugin-contract/conformance")
  const distDirectory = dirname(fileURLToPath(resolved))
  const chunks = join(distDirectory, "chunks")
  const chunk = readdirSync(chunks)
    .filter((name) => name.endsWith(".js"))
    .find((name) => {
      const text = readFileSync(join(chunks, name), "utf8")
      return text.includes("function syntheticProviderFixture") && text.includes("isTrustedSyntheticFixture")
    })
  assert.ok(chunk !== undefined, "the pinned contract exposes a synthetic fixture chunk")
  const module = (await import(`${pathToFileURL(join(chunks, chunk)).href}?separate=pdf-fixture`)) as {
    readonly syntheticProviderFixture: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture
    readonly isTrustedSyntheticFixture: (value: unknown) => boolean
  }
  return module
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

test("the PDF fixture captures an immutable reference before invoking a separately loaded public factory", async () => {
  const referenceBefore = clone(FIXTURE_REFERENCE)
  assert.equal(Object.isFrozen(FIXTURE_REFERENCE), true)
  assert.equal(Object.isFrozen(FIXTURE_REFERENCE.state), true)
  assert.equal(Object.isFrozen(FIXTURE_REFERENCE.inputs), true)
  assert.equal(Object.isFrozen(FIXTURE_REFERENCE.inputs.plan_redact), true)
  assert.equal(Object.isFrozen(FIXTURE_REFERENCE.expectedEffects), true)
  assert.equal(Object.isFrozen(FIXTURE_REFERENCE.accounts), true)

  const second = await separateContractFactory()
  assert.notEqual(second.syntheticProviderFixture, syntheticProviderFixture, "the second factory is a separate module instance")
  let calls = 0
  let captured: Json | undefined
  const fixture = createFixture(
    (spec) => {
      calls += 1
      captured = {
        plugin: spec.plugin,
        accounts: clone(spec.accounts),
        state: clone(spec.state),
        inputs: clone(spec.inputs),
        expectedEffects: clone(spec.expectedEffects),
        hasFetch: typeof (spec as unknown as { readonly fetch?: unknown }).fetch === "function",
        hasAnswerAsk: typeof spec.answerAsk === "function",
        answerAskIsPdf: spec.answerAsk === pdfAnswerAsk,
        fetchIsPdf: (spec as unknown as { readonly fetch?: unknown }).fetch === pdfFixtureFetch,
        refusalDecision: (spec.answerAsk as (ask: { readonly action: string; readonly resources: readonly string[]; readonly probe: string }) => string)({
          action: "pdf.redact",
          resources: ["default:pdf.redact", "default:file.read", "default:file.write"],
          probe: "refusal",
        }),
        approvalDecision: (spec.answerAsk as (ask: { readonly action: string; readonly resources: readonly string[]; readonly probe: string }) => string)({
          action: "pdf.redact",
          resources: ["default:pdf.redact", "default:file.read", "default:file.write"],
          probe: "approval",
        }),
      }
      return second.syntheticProviderFixture(spec)
    },
    {},
    second.isTrustedSyntheticFixture,
  )
  assert.equal(calls, 1)
  assert.equal(second.isTrustedSyntheticFixture(fixture), true, "the separate public kit trusts its own fixture")
  assert.equal(isTrustedSyntheticFixture(fixture), false, "the fixture came from an actual second module instance")
  assert.equal(fixture.plugin, referenceBefore.plugin)
  assert.equal(fixture.plugin, "pdf")
  assert.equal(PDF_FIXTURE_PLUGIN_MATCHES_MANIFEST, true)
  assert.equal(manifest.plugin.name, "pdf")
  assert.deepEqual(fixture.accounts, [])
  assert.deepEqual(fixture.state, {})
  assert.deepEqual(fixture.inputs, referenceBefore.inputs)
  assert.deepEqual(fixture.expectedEffects, {})
  assert.deepEqual(captured, {
    plugin: referenceBefore.plugin,
    accounts: [],
    state: {},
    inputs: referenceBefore.inputs,
    expectedEffects: {},
    hasFetch: true,
    hasAnswerAsk: true,
    answerAskIsPdf: true,
    fetchIsPdf: true,
    refusalDecision: "deny",
    approvalDecision: "approve",
  })
  assert.equal(canonical(FIXTURE_REFERENCE), canonical(referenceBefore), "the immutable reference did not change")
  assert.equal(canonical(createFixture()), canonical(fixture))
  assert.equal(isTrustedSyntheticFixture(createFixture()), true)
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
  assert.equal(Object.isFrozen(fixture.state), true)
  assert.equal(Object.isFrozen(fixture.inputs), true)
  assert.equal(Object.isFrozen(fixture.expectedEffects), true)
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

test("newer-kit controls are opt-in, cloned, validated and preserve the pinned fixture identity", () => {
  const options = { binaryPath: "/synthetic/bin/darkline", timeoutMs: 1_000 }
  const mcpStatus = { "pdf-fixture": { status: "connected" as const } }
  let captured: Json | undefined
  const controlled = createFixture(
    (spec) => {
      captured = spec as unknown as Json
      return syntheticProviderFixture(spec)
    },
    { options, mcpStatus },
  )
  assert.equal(isTrustedSyntheticFixture(controlled), true)
  assert.equal(captured?.plugin, "pdf")
  assert.deepEqual(captured?.options, options)
  assert.deepEqual(captured?.mcpStatus, mcpStatus)
  assert.deepEqual(captured?.accounts, [])
  options.binaryPath = "/changed/later"
  ;(mcpStatus["pdf-fixture"] as { status: string }).status = "failed"
  assert.deepEqual((captured?.options as Json)?.binaryPath, "/synthetic/bin/darkline")
  assert.deepEqual(captured?.mcpStatus, { "pdf-fixture": { status: "connected" } })
  assert.equal(isTrustedSyntheticFixture(controlled), true)

  let overloadSpec: Json | undefined
  const overloaded = createFixture({
    options: { binaryPath: "/synthetic/overload/darkline" },
  })
  assert.equal(isTrustedSyntheticFixture(overloaded), true)
  const overloadedCaptured = createFixture(
    (spec) => {
      overloadSpec = spec as unknown as Json
      return syntheticProviderFixture(spec)
    },
    { options: { binaryPath: "/synthetic/overload/darkline" } },
  )
  assert.equal(isTrustedSyntheticFixture(overloadedCaptured), true)
  assert.deepEqual(overloadSpec?.options, { binaryPath: "/synthetic/overload/darkline" })

  const baselineSpecs: Json[] = []
  createFixture((spec) => {
    baselineSpecs.push(spec as unknown as Json)
    return syntheticProviderFixture(spec)
  })
  assert.equal(baselineSpecs.length, 1)
  assert.equal(Object.hasOwn(baselineSpecs[0] ?? {}, "options"), false)
  assert.equal(Object.hasOwn(baselineSpecs[0] ?? {}, "mcpStatus"), false)
  assert.deepEqual(Object.keys(baselineSpecs[0] ?? {}).sort(), ["accounts", "answerAsk", "expectedEffects", "fetch", "inputs", "plugin", "state"])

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

test("the factory result is checked against the immutable reference and trust is never fabricated", async () => {
  const second = await separateContractFactory()
  // A genuine separate public factory works with ONE argument; its own module checks trust.
  const good = createFixture(second.syntheticProviderFixture)
  assert.equal(second.isTrustedSyntheticFixture(good), true)
  assert.equal(isTrustedSyntheticFixture(good), false, "the fixture came from an actual second module instance")
  assert.equal(good.plugin, "pdf")
  assert.deepEqual(good.accounts, [])
  assert.deepEqual(good.state, {})
  assert.deepEqual(good.inputs, FIXTURE_REFERENCE.inputs)
  assert.deepEqual(good.expectedEffects, {})

  // The genuine second factory receives the actual callbacks, not substituted ones.
  let captured: SyntheticProviderFixtureSpec | undefined
  const capturedFixture = createFixture((spec) => {
    captured = spec
    return second.syntheticProviderFixture(spec)
  })
  assert.equal(captured?.answerAsk, pdfAnswerAsk)
  assert.equal((captured as unknown as { readonly fetch?: unknown } | undefined)?.fetch, pdfFixtureFetch)
  assert.equal(second.isTrustedSyntheticFixture(capturedFixture), true)
  assert.equal(isTrustedSyntheticFixture(capturedFixture), false)

  const makeWrong = (overrides: Partial<SyntheticProviderFixtureSpec>): SyntheticProviderFixture =>
    second.syntheticProviderFixture({
      plugin: "pdf",
      accounts: [],
      state: {},
      inputs: clone(FIXTURE_REFERENCE.inputs),
      expectedEffects: {},
      ...overrides,
    })
  const wrongPlugin = makeWrong({ plugin: "other" })
  const wrongInputs = makeWrong({ inputs: { ...clone(FIXTURE_REFERENCE.inputs), plan_render: { file: "other.pdf" } } })
  const wrongState = makeWrong({ state: { files: ["other.pdf"] } })
  const wrongAccounts = makeWrong({ accounts: [{ alias: "work", credential: "synthetic-pdf-work" }] })
  const wrongEffects = makeWrong({
    expectedEffects: {
      render: {
        operation: "pdf.render",
        account: "default",
        target: "outputs",
        state: { path: ["outputs"], after: { outputs: true } },
      },
    },
  })
  const forged = {
    kind: "synthetic-provider-fixture",
    plugin: "pdf",
    accounts: [],
    state: {},
    inputs: clone(FIXTURE_REFERENCE.inputs),
    expectedEffects: {},
  } as unknown as SyntheticProviderFixture
  const forgedTrusted = Object.freeze({ ...good, trusted: true }) as unknown as SyntheticProviderFixture
  const cases: readonly { readonly label: string; readonly action: () => unknown; readonly pattern: RegExp }[] = [
    { label: "wrong plugin via genuine second factory", action: () => createFixture(() => wrongPlugin), pattern: /SYNTHETIC_FIXTURE_INVALID/u },
    { label: "wrong inputs via genuine second factory", action: () => createFixture(() => wrongInputs), pattern: /SYNTHETIC_FIXTURE_INVALID/u },
    { label: "wrong state via genuine second factory", action: () => createFixture(() => wrongState), pattern: /SYNTHETIC_FIXTURE_INVALID/u },
    { label: "widened accounts via genuine second factory", action: () => createFixture(() => wrongAccounts), pattern: /SYNTHETIC_FIXTURE_INVALID/u },
    { label: "fabricated effects via genuine second factory", action: () => createFixture(() => wrongEffects), pattern: /SYNTHETIC_FIXTURE_INVALID/u },
    { label: "plain mutable fixture object", action: () => createFixture(() => forged), pattern: /SYNTHETIC_FIXTURE_UNTRUSTED/u },
    { label: "frozen fixture with fake trust marker field", action: () => createFixture(() => forgedTrusted), pattern: /SYNTHETIC_FIXTURE_INVALID/u },
    { label: "wrong kind", action: () => createFixture(() => Object.freeze({ kind: "wrong", plugin: "pdf" }) as never), pattern: /SYNTHETIC_FIXTURE_INVALID/u },
    {
      label: "mutating supplied spec fields via genuine second factory",
      action: () =>
        createFixture((spec) => {
          const inputs = (spec as unknown as { inputs: Record<string, unknown> }).inputs
          inputs.plan_render = { file: "other.pdf" }
          return second.syntheticProviderFixture(spec)
        }),
      pattern: /SYNTHETIC_FIXTURE_INVALID/u,
    },
    {
      label: "substituting the answerAsk callback via genuine second factory",
      action: () =>
        createFixture((spec) => {
          ;(spec as unknown as { answerAsk: unknown }).answerAsk = () => "approve"
          return second.syntheticProviderFixture(spec)
        }),
      pattern: /SYNTHETIC_FIXTURE_INVALID/u,
    },
    {
      label: "substituting the fetch callback via genuine second factory",
      action: () =>
        createFixture((spec) => {
          ;(spec as unknown as { fetch: unknown }).fetch = () => ({ status: 200, body: "wrong" })
          return second.syntheticProviderFixture(spec)
        }),
      pattern: /SYNTHETIC_FIXTURE_INVALID/u,
    },
    { label: "non-function factory", action: () => createFixture("not-a-factory" as never), pattern: /SYNTHETIC_FIXTURE_INVALID/u },
  ]
  for (const item of cases) {
    assert.throws(item.action, item.pattern, item.label)
  }
  assert.throws(
    () => createFixture(second.syntheticProviderFixture, {}, () => false),
    /SYNTHETIC_FIXTURE_UNTRUSTED/u,
    "an explicitly supplied foreign verifier is still honoured",
  )
  const explicit = createFixture(second.syntheticProviderFixture, {}, second.isTrustedSyntheticFixture)
  assert.equal(second.isTrustedSyntheticFixture(explicit), true)
  assert.equal(createFixture().plugin, "pdf")
})

test("permission asks require the declared method and default-account resources", () => {
  const commitResources: Readonly<Record<string, readonly string[]>> = {
    "pdf.render": ["default:pdf.render", "default:file.read", "default:file.write"],
    "pdf.transform": ["default:pdf.transform", "default:file.read", "default:file.write"],
    "pdf.export": ["default:pdf.export", "default:file.read", "default:file.write"],
    "pdf.annotate": ["default:pdf.annotate", "default:file.read", "default:file.write"],
    "pdf.form": ["default:pdf.form", "default:file.read", "default:file.write"],
    "pdf.redact": ["default:pdf.redact", "default:file.read", "default:file.write"],
  }
  for (const [action, resources] of Object.entries(commitResources)) {
    assert.equal(pdfAnswerAsk({ action, resources, probe: "refusal" }), "deny")
    for (const probe of ["normal", "approval", "repeat", "uncertain"] as const) {
      assert.equal(pdfAnswerAsk({ action, resources, probe }), "approve")
    }
  }
  assert.equal(pdfAnswerAsk({ action: "pdf.plan_render", resources: ["default:pdf.read", "default:file.read"], probe: "approval" }), "approve")
  assert.equal(pdfAnswerAsk({ action: "pdf.status", resources: ["default:pdf.status"], probe: "approval" }), "approve")
  const before = { action: "pdf.render", resources: [...commitResources["pdf.render"] as string[]], probe: "refusal" }
  pdfAnswerAsk(before as never)
  assert.deepEqual(before.resources, commitResources["pdf.render"])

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
    { action: "pdf.render", resources: commitResources["pdf.render"], probe: "bogus" },
    { action: "pdf.render", resources: commitResources["pdf.render"], probe: "refusal", extra: true },
    { action: "pdf.render", resources: commitResources["pdf.render"], probe: "refusal", account: "work" },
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
