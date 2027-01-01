/**
 * Host proof for the programmatic PDF synthetic fixture over the byte-checked packed entry.
 *
 * The packed `dist/index.js` from an offline `npm pack` is byte-checked against the committed bundle and loaded
 * through the plugin's public setup and the contract's faithful public registration harness with a durable execution
 * journal. Every test uses only a disposable directory, synthetic minimal PDFs and the repository's documented strict
 * fake `darkline` CLI wrapped to record ordered attempts and completed permission events. All six actions prove:
 * - the exact relative output paths and exact file bytes, plus a full tree delta with no staging leftovers;
 * - the complete preview and commit responses including every warning, detail, verification field and recorded argv;
 * - ordered requests including malformed refusals before and after the write, denied asks, the approved write, and
 *   replay before and after a registration restart, with one spawn attempt for the single applied write;
 * - a fresh completed permission decision for every call with the correct default-account method resources, recorded
 *   before the spawn with zero spawn attempts before approval, including an explicit allow rule;
 * - the untouched sibling workspace and the untouched source PDF, checked after every refusal and across disposal and
 *   reopening.
 * The fixture also declares no accounts, state or expectedEffects because local filesystem writes have no generic
 * provider effect; no earlier approval or method count is treated as approval.
 */
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { inspect, isDeepStrictEqual } from "node:util"
import { isTrustedSyntheticFixture, } from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.ts"
import { FIXTURE_REFERENCE, createFixture } from "../conformance/synthetic-fixture.ts"
import {
  assertExactFiles,
  assertTreeDelta,
  assertTreeUnchanged,
  createFixtureLayout,
  normalizeStageArgs,
  openPdfFixtureHost,
  packPackedEntry,
  snapshotTree,
  type BoundaryEvent,
  type DispatchAttempt,
  type FixtureLayout,
  type PackedEntry,
  type PdfFixtureHost,
  type PermissionCheck,
  type RequestRecord,
  type RpcRegistration,
  type TreeSnapshot,
} from "../support/pdf-fixture-host.ts"

const baseRoot = mkdtempSync(join(tmpdir(), "pdf-fixture-host-"))
let packed: PackedEntry | undefined
try {
  packed = packPackedEntry(join(baseRoot, "packed"))
} catch (error) {
  rmSync(baseRoot, { recursive: true, force: true })
  throw error
}
const packedEntry = packed
assert.equal(packedEntry.digest.length, 64, "packed entry has a SHA-256 digest")

after(() => {
  rmSync(baseRoot, { recursive: true, force: true })
})

interface CapturedProperty {
  readonly key: string | symbol
  readonly kind: "data" | "accessor"
  readonly enumerable: boolean
  readonly configurable: boolean
  readonly writable?: boolean
  readonly value?: unknown
  readonly hasGetter?: boolean
  readonly hasSetter?: boolean
}

interface Refusal {
  readonly kind: "error" | "non-error"
  readonly name: string
  readonly message: string
  readonly own: readonly CapturedProperty[]
}

interface ExpectedRefusal {
  readonly type: "failed"
  readonly message: string
  readonly data: JsonRecord
}

interface Invocation {
  readonly ok: boolean
  readonly value?: unknown
  readonly refusal?: Refusal
  readonly record: RequestRecord
  readonly checks: readonly PermissionCheck[]
  readonly spawns: readonly DispatchAttempt[]
}

type JsonRecord = Record<string, unknown>

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

const STANDARD_ERROR_FIELDS = new Set(["stack", "message", "name"])

function sortedOwnKeys(target: object): (string | symbol)[] {
  return Reflect.ownKeys(target).sort((left, right) => {
    const a = typeof left === "string" ? `string:${left}` : `symbol:${String(left)}`
    const b = typeof right === "string" ? `string:${right}` : `symbol:${String(right)}`
    return a < b ? -1 : a > b ? 1 : 0
  })
}

function snapshotProperty(
  target: object,
  key: string | symbol,
  seen: WeakSet<object>,
): CapturedProperty {
  const descriptor = Object.getOwnPropertyDescriptor(target, key)
  if (descriptor === undefined) throw new Error(`own property ${String(key)} disappeared during capture`)
  const common = { key, enumerable: descriptor.enumerable === true, configurable: descriptor.configurable === true }
  if ("value" in descriptor) {
    return {
      ...common,
      kind: "data",
      writable: descriptor.writable === true,
      value: snapshotValue(descriptor.value, seen),
    }
  }
  return {
    ...common,
    kind: "accessor",
    hasGetter: descriptor.get !== undefined,
    hasSetter: descriptor.set !== undefined,
  }
}

function snapshotValue(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) return value
  if (typeof value === "function") return { snapshot: "function", name: value.name }
  if (seen.has(value)) return { snapshot: "circular" }
  if (value instanceof Date) return { snapshot: "date", time: value.getTime() }
  if (value instanceof RegExp) return { snapshot: "regexp", source: value.source, flags: value.flags }
  seen.add(value)
  try {
    const prototype = Object.getPrototypeOf(value)
    const tag = Array.isArray(value)
      ? "array"
      : value instanceof Error
        ? "error"
        : prototype === null
          ? "null"
          : prototype === Object.prototype
            ? "object"
            : "other"
    return {
      snapshot: tag,
      entries: sortedOwnKeys(value).map((key) => snapshotProperty(value, key, seen)),
      ...(value instanceof Error ? { name: value.name, message: value.message } : {}),
    }
  } finally {
    seen.delete(value)
  }
}

/** Capture every own error field except the standard Error name, message and stack before any projection. */
function captureRefusal(error: unknown): Refusal {
  if (!(error instanceof Error)) {
    return {
      kind: "non-error",
      name: typeof error,
      message: String(error),
      own: [
        {
          key: "value",
          kind: "data",
          enumerable: true,
          configurable: true,
          writable: true,
          value: snapshotValue(error),
        },
      ],
    }
  }
  const seen = new WeakSet<object>()
  seen.add(error)
  try {
    return {
      kind: "error",
      name: error.name,
      message: error.message,
      own: sortedOwnKeys(error).flatMap((key) => {
        if (typeof key === "string" && STANDARD_ERROR_FIELDS.has(key)) return []
        return [snapshotProperty(error, key, seen)]
      }),
    }
  } finally {
    seen.delete(error)
  }
}

function expectedCapturedRefusal(expected: ExpectedRefusal): Refusal {
  return captureRefusal(Object.assign(new Error(expected.message), { type: expected.type, data: expected.data }))
}

interface RegistrationSnapshot {
  readonly toolNamespace: string | undefined
  readonly tools: readonly string[]
  readonly rpcRegistrations: readonly RpcRegistration[]
}

function assertMethodList(actual: readonly string[], expectedMethods: readonly string[], label: string, field: string): void {
  const unknown = actual.filter((method) => !expectedMethods.includes(method))
  const missing = expectedMethods.filter((method) => !actual.includes(method))
  if (unknown.length > 0 || missing.length > 0 || actual.length !== expectedMethods.length) {
    throw new Error(
      `${label}: RPC ${field} ${JSON.stringify(actual)} != ${JSON.stringify(expectedMethods)}; undeclared ${JSON.stringify(unknown)}, missing ${JSON.stringify(missing)}`,
    )
  }
}

function assertCompleteRegistration(
  snapshot: RegistrationSnapshot,
  expectedMethods: readonly string[],
  label: string,
): void {
  const expected = [...expectedMethods].sort()
  if (snapshot.toolNamespace !== "pdf") throw new Error(`${label}: tool namespace ${String(snapshot.toolNamespace)} != pdf`)
  if (!isDeepStrictEqual([...snapshot.tools], expected)) {
    throw new Error(`${label}: tool table ${JSON.stringify(snapshot.tools)} != ${JSON.stringify(expected)}`)
  }
  if (snapshot.rpcRegistrations.length !== 1) {
    throw new Error(`${label}: expected one RPC registration, got ${snapshot.rpcRegistrations.length}`)
  }
  const registration = snapshot.rpcRegistrations[0]
  if (registration === undefined) throw new Error(`${label}: missing RPC registration`)
  if (registration.id !== "pdf") throw new Error(`${label}: RPC identity ${String(registration.id)} != pdf`)
  const keyChecks = [
    ["definitionKeys", registration.definitionKeys, ["events", "id", "methods"]],
    ["methodKeys", registration.methodKeys, expected],
    ["eventKeys", registration.eventKeys, []],
    ["handlerKeys", registration.handlerKeys, expected],
  ] as const
  for (const [field, actual, names] of keyChecks) {
    assertMethodList(actual.names, names, label, field)
    if (actual.symbols.length !== 0) {
      throw new Error(`${label}: RPC ${field} has undeclared symbols ${JSON.stringify(actual.symbols)}`)
    }
  }
  const prototypeChecks = [
    ["definitionPrototype", registration.definitionPrototype, "Object"],
    ["methodsPrototype", registration.methodsPrototype, "Object"],
    ["eventsPrototype", registration.eventsPrototype, "Object"],
    ["handlersPrototype", registration.handlersPrototype, "Object"],
  ] as const
  for (const [field, actual, expectedPrototype] of prototypeChecks) {
    if (actual !== expectedPrototype) throw new Error(`${label}: RPC ${field} ${actual} != ${expectedPrototype}`)
  }
  if (
    !isDeepStrictEqual(
      registration.methodTypes,
      expected.map((name) => ({ name, type: "object" })),
    )
  ) {
    throw new Error(`${label}: RPC method types ${JSON.stringify(registration.methodTypes)} do not match ${JSON.stringify(expected)}`)
  }
  if (
    !isDeepStrictEqual(
      registration.handlerTypes,
      expected.map((name) => ({ name, type: "function" })),
    )
  ) {
    throw new Error(`${label}: RPC handler types ${JSON.stringify(registration.handlerTypes)} do not match ${JSON.stringify(expected)}`)
  }
  assertMethodList(registration.declaredMethods, expected, label, "declaredMethods")
  assertMethodList(registration.handlerMethods, expected, label, "handlerMethods")
  assertMethodList(registration.dispatchMethods, expected, label, "dispatchMethods")
}

function expectedResources(method: string): readonly string[] {
  if (method === "status") return ["default:pdf.status"]
  if (method.startsWith("plan_") || ["info", "text", "search", "diff"].includes(method)) {
    return ["default:pdf.read", "default:file.read"]
  }
  return [`default:pdf.${method}`, "default:file.read", "default:file.write"]
}

function checkProblem(
  check: PermissionCheck | undefined,
  method: string,
  expected: {
    readonly decision: "allow" | "deny"
    readonly effect: "allow" | "ask"
    readonly required: boolean
    readonly ruleEffect?: "allow" | "ask" | "deny" | undefined
  },
): string | undefined {
  if (check === undefined) return "no fresh permission check was recorded"
  const action = `pdf.${method}`
  if (check.sessionID !== "ses_pdf_fixture") return `session ${check.sessionID} != ses_pdf_fixture`
  if (check.action !== action) return `action ${check.action} != ${action}`
  const resources = expectedResources(method)
  if (JSON.stringify(check.resources) !== JSON.stringify(resources)) {
    return `resources ${JSON.stringify(check.resources)} != ${JSON.stringify(resources)}`
  }
  if (check.effect !== expected.effect) return `effect ${check.effect} != ${expected.effect}`
  if (expected.ruleEffect !== undefined && check.ruleEffect !== expected.ruleEffect) {
    return `ruleEffect ${check.ruleEffect} != ${expected.ruleEffect}`
  }
  if (check.required !== expected.required) return `required ${String(check.required)} != ${String(expected.required)}`
  if (check.decision !== expected.decision) return `decision ${check.decision} != ${expected.decision}`
  if (check.allowed !== (expected.decision === "allow")) return `allowed ${String(check.allowed)} does not match ${expected.decision}`
  if (check.save !== undefined) return `a fresh ask must not offer save, got ${JSON.stringify(check.save)}`
  if (!check.resources.every((resource) => resource.startsWith("default:"))) return "resources did not name the default alias"
  return undefined
}

function assertCheck(
  check: PermissionCheck | undefined,
  method: string,
  expected: Parameters<typeof checkProblem>[2],
  label = method,
): void {
  const problem = checkProblem(check, method, expected)
  if (problem !== undefined) assert.fail(`${label}: permission check for ${method}: ${problem}`)
}

function assertCapturedRefusal(actual: Refusal, expected: ExpectedRefusal, label: string): void {
  const expectedCaptured = expectedCapturedRefusal(expected)
  if (!isDeepStrictEqual(actual, expectedCaptured)) {
    throw new Error(
      `${label}: full own error ${inspect(actual, { depth: null })} != ${inspect(expectedCaptured, { depth: null })}`,
    )
  }
}

function assertRefusal(invocation: Invocation, expected: ExpectedRefusal, label: string): void {
  const expectedCode = String(expected.data.code)
  if (invocation.ok) throw new Error(`${label}: expected ${expectedCode} refusal but the call succeeded`)
  if (invocation.refusal === undefined) throw new Error(`${label}: expected ${expectedCode} refusal but no error was captured`)
  assertCapturedRefusal(invocation.refusal, expected, label)
}

const expectedRefusal = (
  code: string,
  next: string,
  message: string,
  extraData: JsonRecord = {},
): ExpectedRefusal => ({ type: "failed", message, data: { code, next, ...extraData } })

const inputSchemaRefusal = (method: string): ExpectedRefusal =>
  expectedRefusal(
    "INPUT_INVALID",
    "Pass only the input the method's schema describes.",
    `INPUT_INVALID: ${method}'s input breaks its schema: the value: Unrecognized key: "extra". Next step: Pass only the input the method's schema describes.`,
  )
const accountInputRefusal = (method: string, friction: boolean): ExpectedRefusal => {
  const baseNext = "Remove account from the input; only a method declared accounts: optional takes one."
  const next = friction ? `${baseNext} If the schema or docs are unclear, report the friction to the plugin's maintainers.` : baseNext
  return expectedRefusal(
    "INPUT_INVALID",
    next,
    `INPUT_INVALID: ${method} takes no account. Next step: ${next}`,
  )
}
const commitExtraRefusal = (commit: string): ExpectedRefusal =>
  expectedRefusal(
    "PLAN_INVALID",
    "Call the planning method, then pass the planId it answers.",
    `PLAN_INVALID: ${commit} commits a plan and takes only { planId }: the value: Unrecognized key: "extra". Next step: Call the planning method, then pass the planId it answers.`,
  )
const commitAccountRefusal = (commit: string): ExpectedRefusal =>
  expectedRefusal(
    "PLAN_INVALID",
    "Remove account from the commit input.",
    `PLAN_INVALID: ${commit} commits a plan and takes only { planId }; the grant names the account. Next step: Remove account from the commit input.`,
  )
const permissionDeniedRefusal = (commit: string): ExpectedRefusal =>
  expectedRefusal(
    "PERMISSION_DENIED",
    "The person declined this change, or cannot be asked in this run. Do not ask again, do not try another tool for the same change, and do not look for another way. Tell the person it was not done.",
    `PERMISSION_DENIED: pdf.${commit} was refused: Permission denied: pdf.${commit}. Next step: The person declined this change, or cannot be asked in this run. Do not ask again, do not try another tool for the same change, and do not look for another way. Tell the person it was not done.`,
  )
const wrongPlanRefusal = (planId: string): ExpectedRefusal =>
  expectedRefusal(
    "PLAN_INVALID",
    "Commit the plan through the method its preview named.",
    `PLAN_INVALID: the plan '${planId}' commits render, not export. Next step: Commit the plan through the method its preview named.`,
  )

function assertSpawnTrace(
  spawns: readonly DispatchAttempt[],
  expectedTarget: string,
  expectedArgs: readonly string[],
  expectedCwd: string,
  workspace: string,
  label: string,
): void {
  if (spawns.length !== 1) throw new Error(`${label}: expected exactly 1 spawn attempt, got ${spawns.length}`)
  const spawn = spawns[0]
  if (spawn === undefined) throw new Error(`${label}: missing spawn attempt`)
  if (spawn.target !== expectedTarget) throw new Error(`${label}: spawn target ${spawn.target} != ${expectedTarget}`)
  const normalized = normalizeStageArgs(spawn.args, workspace)
  if (JSON.stringify(normalized) !== JSON.stringify(expectedArgs)) {
    throw new Error(`${label}: spawn argv ${JSON.stringify(normalized)} != ${JSON.stringify(expectedArgs)}`)
  }
  if (spawn.cwd !== expectedCwd) throw new Error(`${label}: spawn cwd ${spawn.cwd} != ${expectedCwd}`)
}

async function invoke(
  host: PdfFixtureHost,
  method: string,
  input: Readonly<Record<string, unknown>>,
): Promise<Invocation> {
  const inputCopy = JSON.parse(JSON.stringify(input)) as unknown
  let ok = true
  let value: unknown
  let refusal: Refusal | undefined
  try {
    value = await host.rpc(method, input)
  } catch (error) {
    ok = false
    refusal = captureRefusal(error)
  }
  assert.deepEqual(input, inputCopy, `${method} preserved caller input values`)
  const record = host.requests.at(-1)
  assert.ok(record !== undefined, `${method} recorded its request at the boundary`)
  assert.equal(record.method, method)
  assert.deepEqual(record.input, inputCopy)
  return {
    ok,
    ...(value === undefined ? {} : { value }),
    ...(refusal === undefined ? {} : { refusal }),
    record,
    checks: record.checks ?? [],
    spawns: record.spawns ?? [],
  }
}

interface ExpectedPreview {
  readonly method: string
  readonly output: Readonly<Record<string, unknown>>
  readonly changes: readonly string[]
  readonly cost: string
  readonly trust: "untrusted"
}

interface ExpectedCommit {
  readonly output: {
    readonly operation: string
    readonly outputPath: string
    readonly result: JsonRecord
  }
  readonly trust: "untrusted"
}

interface ActionExpectation {
  readonly commit: "render" | "transform" | "export" | "annotate" | "form" | "redact"
  readonly operation: string
  readonly outputPath: string
  readonly preview: ExpectedPreview
  readonly expectedDirs: readonly string[]
  readonly expectedFiles: Readonly<Record<string, Buffer>>
  readonly expectedArgs: readonly string[]
  readonly expectedAnswer: ExpectedCommit
}

function assertPreviewAnswer(actual: unknown, expected: ExpectedPreview, label: string): string {
  if (typeof actual !== "object" || actual === null || Array.isArray(actual)) throw new Error(`${label}: preview is not an object`)
  const record = actual as JsonRecord
  const keys = Object.keys(record).sort()
  if (JSON.stringify(keys) !== JSON.stringify(["changes", "cost", "method", "output", "planId", "trust"])) {
    throw new Error(`${label}: preview keys ${JSON.stringify(keys)} do not match the full preview response`)
  }
  const planId = record.planId
  if (typeof planId !== "string" || planId.trim() === "") throw new Error(`${label}: preview planId is not a non-empty string`)
  const rest = { ...record }
  delete rest.planId
  if (!isDeepStrictEqual(rest, expected)) {
    throw new Error(`${label}: preview response ${JSON.stringify(rest)} != ${JSON.stringify(expected)}`)
  }
  return planId
}

function assertCommitAnswer(actual: unknown, expected: ExpectedCommit, label: string): void {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${label}: full commit response ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`)
  }
  if (JSON.stringify(actual).includes(".pdf-plugin-work")) {
    throw new Error(`${label}: private staging path remained in the commit response`)
  }
}

interface ExpectedPermissionEvent {
  readonly decision: "allow" | "deny"
  readonly allowed: boolean
  readonly required: boolean
  readonly effect: "allow" | "ask" | "deny"
  readonly ruleEffect: "allow" | "ask" | "deny"
}

function assertOrderedPermissionBeforeSpawn(
  events: readonly BoundaryEvent[],
  callSeq: number,
  action: string,
  resources: readonly string[],
  expected: ExpectedPermissionEvent,
  label: string,
): void {
  const matches = events
    .map((event, index) => ({ event, index }))
    .filter((item) => item.event.kind === "permission-complete" && item.event.callSeq === callSeq)
  if (matches.length !== 1) throw new Error(`${label}: expected one completed permission event for call ${callSeq}, got ${matches.length}`)
  const match = matches[0] as { readonly event: BoundaryEvent; readonly index: number }
  const permission = match.event
  if (permission.sessionID !== "ses_pdf_fixture") throw new Error(`${label}: permission session ${String(permission.sessionID)}`)
  if (permission.action !== action) throw new Error(`${label}: permission action ${String(permission.action)} != ${action}`)
  if (JSON.stringify(permission.resources) !== JSON.stringify(resources)) {
    throw new Error(`${label}: permission resources ${JSON.stringify(permission.resources)} != ${JSON.stringify(resources)}`)
  }
  if (
    permission.decision !== expected.decision ||
    permission.allowed !== expected.allowed ||
    permission.required !== expected.required ||
    permission.effect !== expected.effect ||
    permission.ruleEffect !== expected.ruleEffect
  ) {
    throw new Error(`${label}: permission event ${JSON.stringify(permission)} != expected ${JSON.stringify(expected)}`)
  }
  const spawnIndexes = events.map((event, index) => ({ event, index })).filter((item) => item.event.kind === "spawn")
  if (spawnIndexes.length !== 1) throw new Error(`${label}: expected one spawn event, got ${spawnIndexes.length}`)
  const spawnIndex = (spawnIndexes[0] as { readonly index: number }).index
  if (spawnIndex <= match.index) throw new Error(`${label}: spawn occurred before completed permission`)
  if (events.slice(0, match.index).some((event) => event.kind === "spawn")) {
    throw new Error(`${label}: a spawn was recorded before completed permission`)
  }
  const afterPermission = events.slice(match.index).map((event) => event.kind)
  if (JSON.stringify(afterPermission) !== JSON.stringify(["permission-complete", "spawn"])) {
    throw new Error(`${label}: events after permission were ${JSON.stringify(afterPermission)}, not one completed permission followed by one spawn`)
  }
}

function normalizeBoundaryEvents(events: readonly BoundaryEvent[], workspace: string): readonly BoundaryEvent[] {
  return events.map((event) => {
    if (event.kind !== "spawn") return { ...event }
    return { ...event, args: normalizeStageArgs(event.args ?? [], workspace) }
  })
}

function assertAttemptTrace(
  attempts: readonly DispatchAttempt[],
  expectedAttempts: readonly DispatchAttempt[],
  workspace: string,
  label: string,
): void {
  const normalized = attempts.map((item) => ({
    target: item.target,
    args: normalizeStageArgs(item.args, workspace),
    cwd: item.cwd,
  }))
  if (!isDeepStrictEqual(normalized, expectedAttempts)) {
    throw new Error(`${label}: complete attempt trace ${JSON.stringify(normalized)} != ${JSON.stringify(expectedAttempts)}`)
  }
}

function assertEventTrace(
  events: readonly BoundaryEvent[],
  expectedEvents: readonly BoundaryEvent[],
  workspace: string,
  label: string,
): void {
  const normalized = normalizeBoundaryEvents(events, workspace)
  if (!isDeepStrictEqual(normalized, expectedEvents)) {
    throw new Error(`${label}: complete boundary trace ${JSON.stringify(normalized)} != ${JSON.stringify(expectedEvents)}`)
  }
}

const permissionEvent = (
  callSeq: number,
  action: string,
  resources: readonly string[],
  expected: ExpectedPermissionEvent,
): BoundaryEvent => ({
  kind: "permission-complete",
  callSeq,
  sessionID: "ses_pdf_fixture",
  action,
  resources: [...resources],
  ...expected,
})

function actionExpectations(layout: FixtureLayout, commit: ActionExpectation["commit"]): ActionExpectation {
  const workspace = layout.workspace
  const absSource = join(workspace, "fixture.pdf")
  const sourceText = layout.sourcePdf.toString("utf8")
  const absolute = (relativePath: string): string => join(workspace, relativePath)
  const extra = (
    command: string,
    args: readonly string[],
    flags: readonly string[],
    positionals: readonly string[],
  ): JsonRecord => ({
    command,
    args: [...args],
    flags: [...flags],
    positionals: [...positionals],
    envOcrModels: null,
    envLog: "",
    envDummyUnwanted: null,
  })
  const writeResult = (
    command: string,
    args: readonly string[],
    flags: readonly string[],
    outputRelative: string,
    body: Buffer,
    options: { readonly details?: JsonRecord; readonly warnings?: readonly string[] } = {},
  ): JsonRecord => ({
    schema: "reader.write/1",
    command,
    inputs: [absSource],
    outputs: [{ path: absolute(outputRelative), bytes: body.length, pages: 2, mode: "rewrite" }],
    dry_run: false,
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.warnings === undefined ? {} : { warnings: [...options.warnings] }),
    ...extra(command, args, flags, [absSource]),
  })
  switch (commit) {
    case "render": {
      const files = {
        "outputs/render/page-1.png": Buffer.from("synthetic-render page 1 of fixture.pdf"),
        "outputs/render/page-2.png": Buffer.from("synthetic-render page 2 of fixture.pdf"),
      }
      const result: JsonRecord = {
        schema: "reader.render/1",
        outputs: [
          { file: absSource, page: 1, path: absolute("outputs/render/page-1.png"), width: 100, height: 100, scale: 1, ms: 1 },
          { file: absSource, page: 2, path: absolute("outputs/render/page-2.png"), width: 100, height: 100, scale: 1, ms: 1 },
        ],
        format: "png",
        ...extra(
          "render",
          ["render", "--json", "--quiet", "--pages=1-2", `-o=${workspace}/render/page-{page}.png`, "--", absSource],
          ["--pages", "-o"],
          [absSource],
        ),
      }
      return {
        commit,
        operation: "render",
        outputPath: "outputs/render",
        preview: {
          method: "render",
          output: { operation: "render", outputPath: "outputs/render" },
          changes: [
            'Render pages from "fixture.pdf" into workspace folder "outputs/render".',
            'Write 2 page images: "outputs/render/page-1.png", "outputs/render/page-2.png".',
          ],
          cost: "Runs locally with no external network call or fee.",
          trust: "untrusted",
        },
        expectedDirs: ["outputs", "outputs/render"],
        expectedFiles: files,
        expectedArgs: [
          "render",
          "--json",
          "--quiet",
          "--pages=1-2",
          "-o=<stage>/render/page-{page}.png",
          "--",
          "<workspace>/fixture.pdf",
        ],
        expectedAnswer: {
          output: {
            operation: "render",
            outputPath: "outputs/render",
            result,
          },
          trust: "untrusted",
        },
      }
    }
    case "transform": {
      const body = Buffer.from(`compress ${absSource}\nflags: -o,--quality,--images\nsource: ${sourceText}`)
      return {
        commit,
        operation: "compress",
        outputPath: "outputs/compressed.pdf",
        preview: {
          method: "transform",
          output: { operation: "compress", outputPath: "outputs/compressed.pdf" },
          changes: [
            'Apply "compress" to fixture.pdf and write "outputs/compressed.pdf".',
            "Transform details: quality 70, recompress images.",
          ],
          cost: "Runs locally with no external network call or fee.",
          trust: "untrusted",
        },
        expectedDirs: ["outputs"],
        expectedFiles: { "outputs/compressed.pdf": body },
        expectedArgs: [
          "compress",
          "--json",
          "--quiet",
          "-o=<stage>/out/output.pdf",
          "--quality=70",
          "--images",
          "--",
          "<workspace>/fixture.pdf",
        ],
        expectedAnswer: {
          output: {
            operation: "compress",
            outputPath: "outputs/compressed.pdf",
            result: writeResult(
              "compress",
              ["compress", "--json", "--quiet", `-o=${workspace}/out/output.pdf`, "--quality=70", "--images", "--", absSource],
              ["-o", "--quality", "--images"],
              "outputs/compressed.pdf",
              body,
              { details: {} },
            ),
          },
          trust: "untrusted",
        },
      }
    }
    case "export": {
      const body = Buffer.from(`export ${absSource}\nflags: --to,-o,--images-dir\nsource: ${sourceText}`)
      return {
        commit,
        operation: "export:md",
        outputPath: "outputs/export.md",
        preview: {
          method: "export",
          output: { operation: "export:md", outputPath: "outputs/export.md" },
          changes: [
            'Export "fixture.pdf" as md to "outputs/export.md"; this creates a workspace copy.',
            'Write any figures into the workspace folder "outputs/export_images".',
          ],
          cost: "Runs locally with no external network call or fee.",
          trust: "untrusted",
        },
        expectedDirs: ["outputs"],
        expectedFiles: { "outputs/export.md": body },
        expectedArgs: [
          "export",
          "--json",
          "--quiet",
          "--to=md",
          "-o=<stage>/out/output.md",
          "--images-dir=<stage>/figures",
          "--",
          "<workspace>/fixture.pdf",
        ],
        expectedAnswer: {
          output: {
            operation: "export:md",
            outputPath: "outputs/export.md",
            result: {
              schema: "reader.export/1",
              file: absSource,
              to: "md",
              output: absolute("outputs/export.md"),
              report: {},
              ...extra(
                "export",
                [
                  "export",
                  "--json",
                  "--quiet",
                  "--to=md",
                  `-o=${workspace}/out/output.md`,
                  `--images-dir=${workspace}/figures`,
                  "--",
                  absSource,
                ],
                ["--to", "-o", "--images-dir"],
                [absSource],
              ),
            },
          },
          trust: "untrusted",
        },
      }
    }
    case "annotate": {
      const body = Buffer.from(`stamp ${absSource}\nflags: -o,--text\nsource: ${sourceText}`)
      return {
        commit,
        operation: "stamp",
        outputPath: "outputs/stamped.pdf",
        preview: {
          method: "annotate",
          output: { operation: "stamp", outputPath: "outputs/stamped.pdf" },
          changes: [
            'Stamp "SYNTHETIC-STAMP-236" on the selected pages. Target "fixture.pdf", written to "outputs/stamped.pdf".',
          ],
          cost: "Runs locally with no external network call or fee.",
          trust: "untrusted",
        },
        expectedDirs: ["outputs"],
        expectedFiles: { "outputs/stamped.pdf": body },
        expectedArgs: [
          "stamp",
          "--json",
          "--quiet",
          "-o=<stage>/out/output.pdf",
          "--text=SYNTHETIC-STAMP-236",
          "--",
          "<workspace>/fixture.pdf",
        ],
        expectedAnswer: {
          output: {
            operation: "stamp",
            outputPath: "outputs/stamped.pdf",
            result: writeResult(
              "stamp",
              ["stamp", "--json", "--quiet", `-o=${workspace}/out/output.pdf`, "--text=SYNTHETIC-STAMP-236", "--", absSource],
              ["-o", "--text"],
              "outputs/stamped.pdf",
              body,
              { details: {} },
            ),
          },
          trust: "untrusted",
        },
      }
    }
    case "form": {
      const body = Buffer.from(`form fill ${absSource}\nfields: fixture_field=synthetic value\nflags: -o,--set,--no-scripts\nsource: ${sourceText}`)
      return {
        commit,
        operation: "form:fill",
        outputPath: "outputs/filled.pdf",
        preview: {
          method: "form",
          output: { operation: "form:fill", outputPath: "outputs/filled.pdf" },
          changes: [
            'Fill 1 form field(s) in "fixture.pdf" and write "outputs/filled.pdf", with the document\'s own scripts not run.',
            'Set form field "fixture_field" to "synthetic value".',
          ],
          cost: "Runs locally with no external network call or fee.",
          trust: "untrusted",
        },
        expectedDirs: ["outputs"],
        expectedFiles: { "outputs/filled.pdf": body },
        expectedArgs: [
          "form",
          "fill",
          "--json",
          "--quiet",
          "-o=<stage>/out/output.pdf",
          "--set=fixture_field=synthetic value",
          "--no-scripts",
          "--",
          "<workspace>/fixture.pdf",
        ],
        expectedAnswer: {
          output: {
            operation: "form:fill",
            outputPath: "outputs/filled.pdf",
            result: writeResult(
              "form fill",
              [
                "form",
                "fill",
                "--json",
                "--quiet",
                `-o=${workspace}/out/output.pdf`,
                "--set=fixture_field=synthetic value",
                "--no-scripts",
                "--",
                absSource,
              ],
              ["-o", "--set", "--no-scripts"],
              "outputs/filled.pdf",
              body,
              { details: {} },
            ),
          },
          trust: "untrusted",
        },
      }
    }
    case "redact": {
      const redacted = sourceText
        .split("SYNTHETIC-PDF-MARKER-236")
        .join("[redacted]")
        .replace(/[\w.+-]+@[\w.-]+\.\w+/gu, "[redacted]")
      const body = Buffer.from(redacted)
      return {
        commit,
        operation: "redact",
        outputPath: "outputs/redacted.pdf",
        preview: {
          method: "redact",
          output: { operation: "redact", outputPath: "outputs/redacted.pdf" },
          changes: [
            'Permanently redact from "fixture.pdf", writing "outputs/redacted.pdf". This is irreversible. Redact is experimental; check the result before sharing.',
            'Remove every occurrence of the text "SYNTHETIC-PDF-MARKER-236".',
            "Remove every checked email pattern match.",
            'Redaction options: hidden copies in bookmarks, properties, XMP, annotations, layers and pieceinfo are removed; areas are filled with "black"; verification must find no remaining content.',
          ],
          cost: "Runs locally with no external network call or fee.",
          trust: "untrusted",
        },
        expectedDirs: ["outputs"],
        expectedFiles: { "outputs/redacted.pdf": body },
        expectedArgs: [
          "redact",
          "--json",
          "--quiet",
          "-o=<stage>/out/output.pdf",
          "--text=SYNTHETIC-PDF-MARKER-236",
          "--pattern=email",
          "--remove-hidden",
          "--",
          "<workspace>/fixture.pdf",
        ],
        expectedAnswer: {
          output: {
            operation: "redact",
            outputPath: "outputs/redacted.pdf",
            result: writeResult(
              "redact",
              [
                "redact",
                "--json",
                "--quiet",
                `-o=${workspace}/out/output.pdf`,
                "--text=SYNTHETIC-PDF-MARKER-236",
                "--pattern=email",
                "--remove-hidden",
                "--",
                absSource,
              ],
              ["-o", "--text", "--pattern", "--remove-hidden"],
              "outputs/redacted.pdf",
              body,
              {
                details: {
                  experimental: true,
                  matches: 1,
                  areas: [],
                  removed: {
                    hidden: [
                      { place: "info", name: "Title", removed: true },
                      { place: "info", name: "Subject", removed: true },
                    ],
                  },
                  verification: {
                    verified: true,
                    characters_left_in_areas: 0,
                    media_left_in_areas: 0,
                    matches_left: 0,
                  },
                },
                warnings: ["redact is experimental: check the result before sharing it"],
              },
            ),
          },
          trust: "untrusted",
        },
      }
    }
  }
}

interface ReadExpectation {
  readonly answer: JsonRecord
  readonly args: readonly string[]
  readonly spawnArgs: readonly string[]
  readonly cwd: string
}

function readExpectation(method: "info" | "text" | "search" | "diff", workspace: string): ReadExpectation {
  const absSource = join(workspace, "fixture.pdf")
  const absDiff = join(workspace, "fixture-diff.pdf")
  const marker = "SYNTHETIC-PDF-MARKER-236"
  const extra = (
    command: string,
    args: readonly string[],
    flags: readonly string[],
    positionals: readonly string[],
  ): JsonRecord => ({
    command,
    args: [...args],
    flags: [...flags],
    positionals: [...positionals],
    envOcrModels: null,
    envLog: "",
    envDummyUnwanted: null,
  })
  switch (method) {
    case "info": {
      const args = ["info", "--json", "--quiet", "--", absSource]
      return {
        args,
        spawnArgs: args.map((arg) => arg.split(workspace).join("<workspace>")),
        cwd: workspace,
        answer: {
          trust: "untrusted",
          file: absSource,
          info: {
            schema: "reader.info/1",
            file: absSource,
            engine: "fake",
            page_count: 2,
            pages: [],
            ...extra("info", args, [], [absSource]),
          },
        },
      }
    }
    case "text": {
      const args = ["text", "--json", "--quiet", "--pages=1", "--", absSource]
      const records = [1, 2].map((page) => ({
        schema: "reader.text/1",
        file: absSource,
        page,
        width: 612,
        height: 792,
        source: "pdf",
        text: `Page ${page} text`,
        ...extra("text", args, ["--pages"], [absSource]),
      }))
      return {
        args,
        spawnArgs: args.map((arg) => arg.split(workspace).join("<workspace>")),
        cwd: workspace,
        answer: { trust: "untrusted", schema: "reader.text/1", records },
      }
    }
    case "search": {
      const args = ["search", "--json", "--quiet", "--", absSource, marker]
      return {
        args,
        spawnArgs: args.map((arg) => arg.split(workspace).join("<workspace>")),
        cwd: workspace,
        answer: {
          trust: "untrusted",
          schema: "reader.search/1",
          file: absSource,
          matches: [{ file: absSource, page: 1, text: marker }],
          ...extra("search", args, [], [absSource, marker]),
        },
      }
    }
    case "diff": {
      const args = ["diff", "--json", "--quiet", "--", absSource, absDiff]
      return {
        args,
        spawnArgs: args.map((arg) => arg.split(workspace).join("<workspace>")),
        cwd: workspace,
        answer: {
          trust: "untrusted",
          schema: "reader.diff/2",
          a: absSource,
          b: absDiff,
          page_count_a: 2,
          page_count_b: 2,
          identical: true,
          summary: {
            inserts: 0,
            deletes: 0,
            changes: 0,
            moves: 0,
            text: 0,
            pages: 0,
            graphics: 0,
            forms: 0,
            annotations: 0,
          },
          lines: { a: 0, b: 0, matched: 0 },
          pages: [],
          changes: [],
          ...extra("diff", args, [], [absSource, absDiff]),
        },
      }
    }
  }
}

function statusExpectation(): ReadExpectation {
  return {
    args: ["--version"],
    spawnArgs: ["--version"],
    cwd: process.cwd(),
    answer: {
      name: "pdf",
      version: "0.0.9",
      host: {
        version: "2.6.7",
        range: "2.6.7",
        tested: [],
        note: "OpenCode 2.6.7 is the supported target for pdf, and has not been recorded as tested yet.",
      },
      state: "ready",
      accounts: [],
      unguardedAgents: [],
      nextStep: null,
    },
  }
}

function assertReadAnswer(method: "info" | "text" | "search" | "diff", actual: unknown, workspace: string, label: string): void {
  const expected = readExpectation(method, workspace)
  if (!isDeepStrictEqual(actual, expected.answer)) {
    throw new Error(`${label}: ${method} full response ${JSON.stringify(actual)} != ${JSON.stringify(expected.answer)}`)
  }
}

const COMMIT_CASES: readonly {
  readonly id: string
  readonly plan: "plan_render" | "plan_transform" | "plan_export" | "plan_annotate" | "plan_form" | "plan_redact"
  readonly commit: ActionExpectation["commit"]
}[] = [
  { id: "pdf.render", plan: "plan_render", commit: "render" },
  { id: "pdf.transform", plan: "plan_transform", commit: "transform" },
  { id: "pdf.export", plan: "plan_export", commit: "export" },
  { id: "pdf.annotate", plan: "plan_annotate", commit: "annotate" },
  { id: "pdf.form", plan: "plan_form", commit: "form" },
  { id: "pdf.redact", plan: "plan_redact", commit: "redact" },
]

for (const action of COMMIT_CASES) {
  test(`the packed PDF entry proves ${action.id}: exact bytes, full response and tree delta, ordered refusals, fresh asks and restart replay`, async () => {
    const caseRoot = join(baseRoot, action.commit)
    const layout = createFixtureLayout(caseRoot)
    const expected = actionExpectations(layout, action.commit)
    const initialWorkspace = snapshotTree(layout.workspace)
    const initialSibling = snapshotTree(layout.sibling)
    const sourceBefore = readFileSync(join(layout.workspace, "fixture.pdf"))
    assert.equal(sourceBefore.equals(layout.sourcePdf), true)

    const fixtureOptions: Readonly<Record<string, unknown>> = { binaryPath: layout.boundary.bin }
    const fixture = createFixture({ options: fixtureOptions })
    assert.equal(isTrustedSyntheticFixture(fixture), true)
    assert.deepEqual(fixture.accounts, [])
    assert.deepEqual(fixture.state, {})
    assert.deepEqual(fixture.expectedEffects, {})
    const planInput = structuredClone(fixture.inputs[action.plan]) as Readonly<Record<string, unknown>>
    assert.ok(planInput !== undefined)
    const planAction = `pdf.${action.plan}`
    const commitAction = `pdf.${action.commit}`
    const planResources = expectedResources(action.plan)
    const commitResources = expectedResources(action.commit)
    const readPermission = permissionEvent(2, planAction, planResources, {
      decision: "allow",
      allowed: true,
      required: false,
      effect: "allow",
      ruleEffect: "allow",
    })
    const deniedCommitPermission = (callSeq: number, ruleEffect: "allow" | "ask"): BoundaryEvent =>
      permissionEvent(callSeq, commitAction, commitResources, {
        decision: "deny",
        allowed: false,
        required: true,
        effect: "ask",
        ruleEffect,
      })
    const allowCommitPermission = (callSeq: number, ruleEffect: "allow" | "ask"): BoundaryEvent =>
      permissionEvent(callSeq, commitAction, commitResources, {
        decision: "allow",
        allowed: true,
        required: true,
        effect: "ask",
        ruleEffect,
      })
    const spawnEvent: BoundaryEvent = { kind: "spawn", target: layout.boundary.bin, args: [...expected.expectedArgs], cwd: layout.workspace }
    const expectedBeforeRestartEvents = [
      readPermission,
      deniedCommitPermission(5, "allow"),
      allowCommitPermission(6, "allow"),
      spawnEvent,
      deniedCommitPermission(8, "allow"),
      allowCommitPermission(9, "allow"),
    ]
    const expectedAllEvents = [
      ...expectedBeforeRestartEvents,
      deniedCommitPermission(0, "ask"),
      allowCommitPermission(1, "ask"),
    ]

    let host = await openPdfFixtureHost({
      entry: packedEntry.entry,
      layout,
      options: fixtureOptions,
      access: "ask-changes",
      answer: "deny",
    })
    let planId = ""
    let firstPreview: unknown
    let committed: unknown
    let requestCursor = 0
    let afterApproval: TreeSnapshot | undefined
    let firstDisposeAttempts: ReturnType<typeof layout.boundary.attempts> | undefined
    let firstDisposeEvents: readonly BoundaryEvent[] | undefined
    try {
      // An explicit allow rule must not suppress the forced fresh ask under ask-changes.
      host.addAgentRule({ action: `pdf.${action.commit}`, resource: "*", effect: "allow" })
      assertCompleteRegistration(host, Object.keys(manifest.methods).sort(), `${action.id} registration`)

      // 1. Malformed preview with an unknown extra argument: refused at the request boundary before any dispatch.
      const malformedPreview = await invoke(host, action.plan, { ...planInput, extra: "not-allowed" })
      assertRefusal(malformedPreview, inputSchemaRefusal(action.plan), `${action.id} malformed preview`)
      assert.equal(malformedPreview.checks.length, 0)
      assert.equal(malformedPreview.spawns.length, 0)
      assertTreeUnchanged(initialWorkspace, snapshotTree(layout.workspace), `${action.id} malformed preview workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} malformed preview sibling`)
      requestCursor += 1

      // 2. Malformed preview naming a non-declared account alias: refused before any dispatch.
      const wrongAliasPreview = await invoke(host, action.plan, { ...planInput, account: "work" })
      assertRefusal(wrongAliasPreview, accountInputRefusal(action.plan, true), `${action.id} wrong alias preview`)
      assert.equal(wrongAliasPreview.checks.length, 0)
      assert.equal(wrongAliasPreview.spawns.length, 0)
      assertTreeUnchanged(initialWorkspace, snapshotTree(layout.workspace), `${action.id} wrong alias preview workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} wrong alias preview sibling`)
      requestCursor += 1

      // 3. Valid preview: one fresh allow check for the read method, exact full preview, no write and no spawn.
      const previewRun = await invoke(host, action.plan, planInput)
      assert.equal(previewRun.ok, true, JSON.stringify(previewRun.refusal))
      assert.equal(previewRun.checks.length, 1)
      assertCheck(previewRun.checks[0], action.plan, { decision: "allow", effect: "allow", required: false, ruleEffect: "allow" })
      assert.equal(previewRun.spawns.length, 0)
      firstPreview = previewRun.value
      planId = assertPreviewAnswer(previewRun.value, expected.preview, action.plan)
      assertTreeUnchanged(initialWorkspace, snapshotTree(layout.workspace), `${action.id} preview workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} preview sibling`)
      requestCursor += 1

      // 4. Malformed commits before the write: extra argument and foreign account alias are both refused.
      for (const [label, input, expectedRefusal] of [
        ["extra argument", { planId, extra: true }, commitExtraRefusal(action.commit)],
        ["foreign account alias", { planId, account: "work" }, commitAccountRefusal(action.commit)],
      ] as const) {
        const refused = await invoke(host, action.commit, input)
        assertRefusal(refused, expectedRefusal, `${action.id} ${label}`)
        assert.equal(refused.checks.length, 0)
        assert.equal(refused.spawns.length, 0)
        assertTreeUnchanged(initialWorkspace, snapshotTree(layout.workspace), `${action.id} ${label} workspace`)
        assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} ${label} sibling`)
        requestCursor += 1
      }

      // 5. Denied commit ask: a real fresh denied decision, no spawn, no tree change, plan remains usable.
      const denied = await invoke(host, action.commit, { planId })
      assertRefusal(denied, permissionDeniedRefusal(action.commit), `${action.id} denied commit`)
      assert.equal(denied.checks.length, 1)
      assertCheck(denied.checks[0], action.commit, { decision: "deny", effect: "ask", required: true })
      assert.equal(denied.checks[0]?.ruleEffect, "allow", "an explicit allow rule still yields a forced fresh ask")
      assert.equal(denied.spawns.length, 0)
      assertTreeUnchanged(initialWorkspace, snapshotTree(layout.workspace), `${action.id} denied commit workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} denied commit sibling`)
      requestCursor += 1

      // 6. Approved commit: fresh allow answer, one ordered completed approval before the single boundary spawn with
      // exact argv, exact full response, exact bytes and exact tree delta.
      assert.equal(layout.boundary.attempts().length, 0, `${action.id} had zero boundary attempts before approval`)
      const eventsBeforeApproval = layout.boundary.events()
      assert.equal(
        eventsBeforeApproval.filter((event) => event.kind === "permission-complete" && event.action === `pdf.${action.commit}` && event.decision === "allow").length,
        0,
        `${action.id} had no completed approval before the approved call`,
      )
      host.setAnswer("allow")
      const eventsBeforeApproved = layout.boundary.events().length
      const approved = await invoke(host, action.commit, { planId })
      assert.equal(approved.ok, true, JSON.stringify(approved.refusal))
      assert.equal(approved.checks.length, 1)
      assertCheck(approved.checks[0], action.commit, { decision: "allow", effect: "ask", required: true })
      assert.equal(approved.checks[0]?.ruleEffect, "allow")
      assert.equal(approved.spawns.length, 1)
      assertSpawnTrace(approved.spawns, layout.boundary.bin, expected.expectedArgs, layout.workspace, layout.workspace, action.id)
      assertOrderedPermissionBeforeSpawn(
        layout.boundary.events().slice(eventsBeforeApproved),
        approved.record.seq,
        commitAction,
        commitResources,
        { decision: "allow", allowed: true, required: true, effect: "ask", ruleEffect: "allow" },
        action.id,
      )
      committed = approved.value
      assertCommitAnswer(approved.value, expected.expectedAnswer, action.id)
      afterApproval = snapshotTree(layout.workspace)
      assertTreeDelta(initialWorkspace, afterApproval, { dirs: expected.expectedDirs, files: expected.expectedFiles }, action.id)
      assertExactFiles(layout.workspace, expected.expectedFiles, action.id)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} approved sibling`)
      assert.equal(readFileSync(join(layout.workspace, "fixture.pdf")).equals(layout.sourcePdf), true, "source PDF bytes stayed unchanged")
      assert.equal(existsSync(layout.workspace), true)
      requestCursor += 1

      // 7. Refusals after the applied write: malformed commit and wrong plan payload leave tree and file metadata intact.
      const malformedAfter = await invoke(host, action.commit, { planId, extra: true })
      assertRefusal(malformedAfter, commitExtraRefusal(action.commit), `${action.id} malformed after write`)
      assert.equal(malformedAfter.checks.length, 0)
      assert.equal(malformedAfter.spawns.length, 0)
      assertTreeUnchanged(afterApproval, snapshotTree(layout.workspace), `${action.id} malformed after write workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} malformed after write sibling`)
      requestCursor += 1

      // 8. Replay before restart: deny asks freshly and refuses, allow asks freshly and returns the first result
      // with zero second attempts and no tree change.
      host.setAnswer("deny")
      const replayDenied = await invoke(host, action.commit, { planId })
      assertRefusal(replayDenied, permissionDeniedRefusal(action.commit), `${action.id} replay denied`)
      assert.equal(replayDenied.checks.length, 1)
      assertCheck(replayDenied.checks[0], action.commit, { decision: "deny", effect: "ask", required: true })
      assert.equal(replayDenied.spawns.length, 0)
      assertTreeUnchanged(afterApproval, snapshotTree(layout.workspace), `${action.id} replay denied workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} replay denied sibling`)
      requestCursor += 1

      host.setAnswer("allow")
      const replay = await invoke(host, action.commit, { planId })
      assert.equal(replay.ok, true, JSON.stringify(replay.refusal))
      assert.deepEqual(replay.value, committed)
      assert.equal(replay.checks.length, 1)
      assertCheck(replay.checks[0], action.commit, { decision: "allow", effect: "ask", required: true })
      assert.equal(replay.spawns.length, 0)
      assertTreeUnchanged(afterApproval, snapshotTree(layout.workspace), `${action.id} replay allow workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} replay allow sibling`)
      requestCursor += 1

      assert.equal(host.requests.length, requestCursor)
      assert.deepEqual(
        host.requests.map((record) => [record.method, record.ok]),
        [
          [action.plan, false],
          [action.plan, false],
          [action.plan, true],
          [action.commit, false],
          [action.commit, false],
          [action.commit, false],
          [action.commit, true],
          [action.commit, false],
          [action.commit, false],
          [action.commit, true],
        ],
        `${action.id} ordered requests before restart`,
      )
      assert.equal(layout.boundary.attempts().length, 1, "only the approved commit attempted the boundary")
      firstDisposeAttempts = layout.boundary.attempts()
      firstDisposeEvents = layout.boundary.events()
    } finally {
      await host.dispose()
    }

    assert.ok(afterApproval !== undefined, "the approved snapshot was captured before disposal")
    assert.ok(firstDisposeAttempts !== undefined && firstDisposeEvents !== undefined)
    assert.deepEqual(layout.boundary.attempts(), firstDisposeAttempts, `${action.id} first disposal changed boundary attempts`)
    assert.deepEqual(
      normalizeBoundaryEvents(layout.boundary.events(), layout.workspace),
      normalizeBoundaryEvents(firstDisposeEvents, layout.workspace),
      `${action.id} first disposal changed the event trace`,
    )
    assert.deepEqual(normalizeBoundaryEvents(layout.boundary.events(), layout.workspace), expectedBeforeRestartEvents, `${action.id} complete trace after first disposal`)
    assert.equal(layout.boundary.attempts().length, 1)
    assertSpawnTrace(layout.boundary.attempts(), layout.boundary.bin, expected.expectedArgs, layout.workspace, layout.workspace, `${action.id} spawn trace after first disposal`)
    assertTreeUnchanged(afterApproval, snapshotTree(layout.workspace), `${action.id} disposal workspace`)
    assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} disposal sibling`)

    // 9. Restart the packed plugin on the same durable journal and workspace. Reopening preserves the exact original
    // approved snapshot; the first replay asks fresh and can be denied with no spawn; the next approval returns the
    // cached answer and writes nothing.
    let finalDisposeAttempts: ReturnType<typeof layout.boundary.attempts> | undefined
    let finalDisposeEvents: readonly BoundaryEvent[] | undefined
    let finalDisposeWorkspace: TreeSnapshot | undefined
    let finalDisposeSibling: TreeSnapshot | undefined
    host = await openPdfFixtureHost({
      entry: packedEntry.entry,
      layout,
      options: fixtureOptions,
      access: "ask-changes",
      answer: "deny",
    })
    try {
      assertTreeUnchanged(afterApproval, snapshotTree(layout.workspace), `${action.id} reopen workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} reopen sibling`)
      const attemptsBeforeRestart = layout.boundary.attempts().length
      const replayDenied = await invoke(host, action.commit, { planId })
      assertRefusal(replayDenied, permissionDeniedRefusal(action.commit), `${action.id} restart replay denied`)
      assert.equal(replayDenied.checks.length, 1)
      assertCheck(replayDenied.checks[0], action.commit, { decision: "deny", effect: "ask", required: true })
      assert.equal(replayDenied.spawns.length, 0)
      assertTreeUnchanged(afterApproval, snapshotTree(layout.workspace), `${action.id} restart replay denied workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} restart replay denied sibling`)

      host.setAnswer("allow")
      const restartReplay = await invoke(host, action.commit, { planId })
      assert.equal(restartReplay.ok, true, JSON.stringify(restartReplay.refusal))
      assert.deepEqual(restartReplay.value, committed)
      assert.equal(restartReplay.checks.length, 1)
      assertCheck(restartReplay.checks[0], action.commit, { decision: "allow", effect: "ask", required: true })
      assert.equal(restartReplay.spawns.length, 0)
      assert.equal(layout.boundary.attempts().length, attemptsBeforeRestart, "restart replay made no second boundary attempt")
      assertTreeUnchanged(afterApproval, snapshotTree(layout.workspace), `${action.id} restart replay allow workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} restart replay allow sibling`)

      const malformedAfterRestart = await invoke(host, action.commit, { planId, account: "work" })
      assertRefusal(malformedAfterRestart, commitAccountRefusal(action.commit), `${action.id} restart malformed`)
      assert.equal(malformedAfterRestart.checks.length, 0)
      assert.equal(malformedAfterRestart.spawns.length, 0)
      assertTreeUnchanged(afterApproval, snapshotTree(layout.workspace), `${action.id} restart malformed workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} restart malformed sibling`)

      assert.equal(layout.boundary.attempts().length, 1)
      assert.deepEqual(host.requests.map((record) => [record.method, record.ok]), [
        [action.commit, false],
        [action.commit, true],
        [action.commit, false],
      ])
      assert.equal(JSON.stringify(firstPreview).includes(expected.outputPath), true)
      finalDisposeAttempts = layout.boundary.attempts()
      finalDisposeEvents = layout.boundary.events()
      finalDisposeWorkspace = snapshotTree(layout.workspace)
      finalDisposeSibling = snapshotTree(layout.sibling)
    } finally {
      await host.dispose()
    }
    assert.ok(finalDisposeAttempts !== undefined && finalDisposeEvents !== undefined)
    assert.ok(finalDisposeWorkspace !== undefined && finalDisposeSibling !== undefined)
    assert.deepEqual(layout.boundary.attempts(), finalDisposeAttempts, `${action.id} final disposal changed boundary attempts`)
    assert.equal(layout.boundary.attempts().length, 1)
    assertSpawnTrace(layout.boundary.attempts(), layout.boundary.bin, expected.expectedArgs, layout.workspace, layout.workspace, `${action.id} spawn trace after final disposal`)
    assert.deepEqual(
      normalizeBoundaryEvents(layout.boundary.events(), layout.workspace),
      normalizeBoundaryEvents(finalDisposeEvents, layout.workspace),
      `${action.id} final disposal changed the event trace`,
    )
    assert.deepEqual(normalizeBoundaryEvents(layout.boundary.events(), layout.workspace), expectedAllEvents, `${action.id} complete trace after final disposal`)
    assertTreeUnchanged(finalDisposeWorkspace, snapshotTree(layout.workspace), `${action.id} final disposal workspace`)
    assertTreeUnchanged(finalDisposeSibling, snapshotTree(layout.sibling), `${action.id} final disposal sibling`)
    assertTreeUnchanged(afterApproval, snapshotTree(layout.workspace), `${action.id} final workspace vs approved`)
    assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${action.id} final sibling vs initial`)
  })
}

test("the fixture read inputs, cross-plan refusal and faulty observation controls fail when results, accounts, permissions, state or attempts are wrong", async () => {
  const caseRoot = join(baseRoot, "reads-and-controls")
  const layout = createFixtureLayout(caseRoot)
  const initialWorkspace = snapshotTree(layout.workspace)
  const initialSibling = snapshotTree(layout.sibling)
  const fixture = createFixture({ options: { binaryPath: layout.boundary.bin } })
  assert.deepEqual(fixture.expectedEffects, {})
  const readPermissionExpected: ExpectedPermissionEvent = {
    decision: "allow",
    allowed: true,
    required: false,
    effect: "allow",
    ruleEffect: "allow",
  }
  const expectedReadEvents: BoundaryEvent[] = []
  const expectedReadAttempts: DispatchAttempt[] = []
  let readSeq = 0
  for (const method of ["info", "text", "search", "diff"] as const) {
    const expectedRead = readExpectation(method, layout.workspace)
    expectedReadEvents.push(permissionEvent(readSeq, `pdf.${method}`, expectedResources(method), readPermissionExpected))
    expectedReadEvents.push({ kind: "spawn", target: layout.boundary.bin, args: [...expectedRead.spawnArgs], cwd: expectedRead.cwd })
    expectedReadAttempts.push({ target: layout.boundary.bin, args: [...expectedRead.spawnArgs], cwd: expectedRead.cwd })
    readSeq += 1
  }
  const expectedStatus = statusExpectation()
  expectedReadEvents.push(permissionEvent(readSeq, "pdf.status", expectedResources("status"), readPermissionExpected))
  expectedReadEvents.push({ kind: "spawn", target: layout.boundary.bin, args: [...expectedStatus.spawnArgs], cwd: expectedStatus.cwd })
  expectedReadAttempts.push({ target: layout.boundary.bin, args: [...expectedStatus.spawnArgs], cwd: expectedStatus.cwd })
  readSeq += 1
  expectedReadEvents.push(permissionEvent(readSeq, "pdf.plan_render", expectedResources("plan_render"), readPermissionExpected))
  let readDisposeAttempts: ReturnType<typeof layout.boundary.attempts> | undefined
  let readDisposeEvents: readonly BoundaryEvent[] | undefined
  let readDisposeWorkspace: TreeSnapshot | undefined
  let readDisposeSibling: TreeSnapshot | undefined
  const host = await openPdfFixtureHost({
    entry: packedEntry.entry,
    layout,
    options: { binaryPath: layout.boundary.bin },
    access: "all",
    answer: "allow",
  })
  try {
    assertCompleteRegistration(host, Object.keys(manifest.methods).sort(), "read host registration")
    // Fixture read inputs are positive, untrusted and side-effect-free, with exact argv, destinations and full output.
    const readRuns = new Map<string, Invocation>()
    for (const method of ["info", "text", "search", "diff"] as const) {
      const input = structuredClone(fixture.inputs[method]) as Readonly<Record<string, unknown>>
      const eventMark = host.boundary.events().length
      const run = await invoke(host, method, input)
      assert.equal(run.ok, true, `${method}: ${JSON.stringify(run.refusal)}`)
      assert.equal(run.checks.length, 1)
      assertCheck(run.checks[0], method, { decision: "allow", effect: "allow", required: false, ruleEffect: "allow" })
      assertOrderedPermissionBeforeSpawn(
        host.boundary.events().slice(eventMark),
        run.record.seq,
        `pdf.${method}`,
        expectedResources(method),
        { decision: "allow", allowed: true, required: false, effect: "allow", ruleEffect: "allow" },
        `${method} read temporal order`,
      )
      const expectedRead = readExpectation(method, layout.workspace)
      assertSpawnTrace(run.spawns, layout.boundary.bin, expectedRead.spawnArgs, expectedRead.cwd, layout.workspace, method)
      assertReadAnswer(method, run.value, layout.workspace, method)
      assertTreeUnchanged(initialWorkspace, snapshotTree(layout.workspace), `${method} read workspace`)
      assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), `${method} read sibling`)
      readRuns.set(method, run)
    }
    const statusEventMark = host.boundary.events().length
    const statusRun = await invoke(host, "status", structuredClone(fixture.inputs.status) as Readonly<Record<string, unknown>>)
    assert.equal(statusRun.ok, true, JSON.stringify(statusRun.refusal))
    assert.equal(statusRun.checks.length, 1)
    assertCheck(statusRun.checks[0], "status", { decision: "allow", effect: "allow", required: false, ruleEffect: "allow" })
    assertOrderedPermissionBeforeSpawn(
      host.boundary.events().slice(statusEventMark),
      statusRun.record.seq,
      "pdf.status",
      expectedResources("status"),
      { decision: "allow", allowed: true, required: false, effect: "allow", ruleEffect: "allow" },
      "status temporal order",
    )
    assertSpawnTrace(statusRun.spawns, layout.boundary.bin, expectedStatus.spawnArgs, expectedStatus.cwd, layout.workspace, "status")
    assert.deepEqual(statusRun.value, expectedStatus.answer, "status full response")
    assertTreeUnchanged(initialWorkspace, snapshotTree(layout.workspace), "status read workspace")
    assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), "status read sibling")

    // Wrong plan payload: a render plan used on export is refused before any spawn or tree change.
    const renderPlan = await invoke(host, "plan_render", structuredClone(fixture.inputs.plan_render) as Readonly<Record<string, unknown>>)
    assert.equal(renderPlan.ok, true)
    const renderPlanId = (renderPlan.value as Record<string, unknown>).planId
    assert.equal(typeof renderPlanId, "string")
    const beforeWrongPlan = snapshotTree(layout.workspace)
    const attemptsBeforeWrongPlan = layout.boundary.attempts().length
    const wrongPlan = await invoke(host, "export", { planId: renderPlanId as string })
    assertRefusal(wrongPlan, wrongPlanRefusal(renderPlanId as string), "wrong plan payload")
    assert.equal(wrongPlan.spawns.length, 0)
    assert.equal(layout.boundary.attempts().length, attemptsBeforeWrongPlan)
    assertTreeUnchanged(beforeWrongPlan, snapshotTree(layout.workspace), "wrong plan payload workspace")
    assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), "wrong plan payload sibling")

    // Deliberate faulty observations injected into the actual validators must fail; valid observations must pass.
    const infoRun = readRuns.get("info") as Invocation
    const infoExpected = readExpectation("info", layout.workspace)
    const faultyInfo = clone(infoExpected.answer)
    ;(faultyInfo.info as JsonRecord).page_count = 3
    assert.throws(
      () => assertReadAnswer("info", faultyInfo, layout.workspace, "faulty info count"),
      /full response/u,
    )
    const faultyInfoPath = clone(infoExpected.answer)
    faultyInfoPath.file = join(layout.sibling, "fixture.pdf")
    assert.throws(
      () => assertReadAnswer("info", faultyInfoPath, layout.workspace, "faulty info destination"),
      /full response/u,
    )
    assert.doesNotThrow(() => assertReadAnswer("info", infoRun.value, layout.workspace, "valid info"))

    assertSpawnTrace(infoRun.spawns, layout.boundary.bin, infoExpected.spawnArgs, infoExpected.cwd, layout.workspace, "valid info spawn")
    const infoSpawn = infoRun.spawns[0]
    assert.ok(infoSpawn !== undefined)
    assert.throws(
      () => assertSpawnTrace([], layout.boundary.bin, infoExpected.spawnArgs, infoExpected.cwd, layout.workspace, "missing read attempt"),
      /exactly 1 spawn/u,
    )
    assert.throws(
      () => assertSpawnTrace([infoSpawn, infoSpawn], layout.boundary.bin, infoExpected.spawnArgs, infoExpected.cwd, layout.workspace, "duplicate read attempt"),
      /exactly 1 spawn/u,
    )
    assert.throws(
      () => assertSpawnTrace([{ ...infoSpawn, args: infoSpawn.args.slice(1) }], layout.boundary.bin, infoExpected.spawnArgs, infoExpected.cwd, layout.workspace, "wrong read argv"),
      /spawn argv/u,
    )
    assert.throws(
      () => assertSpawnTrace(infoRun.spawns, layout.boundary.bin, expectedStatus.spawnArgs, expectedStatus.cwd, layout.workspace, "wrong status argv"),
      /spawn argv/u,
    )
    assertSpawnTrace(statusRun.spawns, layout.boundary.bin, expectedStatus.spawnArgs, expectedStatus.cwd, layout.workspace, "valid status spawn")

    const statusCheck = statusRun.checks[0] as PermissionCheck
    assertCheck(statusCheck, "status", { decision: "allow", effect: "allow", required: false, ruleEffect: "allow" })
    assert.throws(
      () => assertCheck({ ...statusCheck, decision: "deny" }, "status", { decision: "allow", effect: "allow", required: false, ruleEffect: "allow" }, "faulty status decision"),
      /decision deny/u,
    )
    assert.throws(
      () => assertCheck({ ...statusCheck, resources: ["work:pdf.status"] }, "status", { decision: "allow", effect: "allow", required: false, ruleEffect: "allow" }, "faulty status alias"),
      /resources/u,
    )
    assert.throws(
      () => assertCheck({ ...statusCheck, action: "pdf.text" }, "status", { decision: "allow", effect: "allow", required: false, ruleEffect: "allow" }, "faulty status action"),
      /action pdf\.text/u,
    )
    assert.throws(
      () => assertCheck({ ...statusCheck, required: true }, "status", { decision: "allow", effect: "allow", required: false, ruleEffect: "allow" }, "faulty status required"),
      /required true/u,
    )
    assert.throws(
      () => assertCheck(undefined, "status", { decision: "allow", effect: "allow", required: false, ruleEffect: "allow" }, "missing status permission"),
      /no fresh permission check/u,
    )

    const wrongPlanExpectedRefusal = wrongPlanRefusal(renderPlanId as string)
    assertRefusal(wrongPlan, wrongPlanExpectedRefusal, "valid full refusal")
    const refusalError = (expected: ExpectedRefusal): Error & JsonRecord =>
      Object.assign(new Error(expected.message), { type: expected.type, data: clone(expected.data) }) as unknown as Error & JsonRecord
    const faultyError = (mutate: (error: Error & JsonRecord) => void): Error => {
      const error = refusalError(wrongPlanExpectedRefusal)
      mutate(error)
      return error
    }
    assert.doesNotThrow(() =>
      assertCapturedRefusal(
        captureRefusal(refusalError(wrongPlanExpectedRefusal)),
        wrongPlanExpectedRefusal,
        "valid pre-capture error",
      ),
    )
    const changedStack = refusalError(wrongPlanExpectedRefusal)
    changedStack.stack = "a different standard stack trace"
    assert.doesNotThrow(() =>
      assertCapturedRefusal(captureRefusal(changedStack), wrongPlanExpectedRefusal, "standard stack ignored"),
    )
    const wrongCodeError = refusalError(wrongPlanExpectedRefusal)
    ;(wrongCodeError.data as JsonRecord).code = "PERMISSION_DENIED"
    assert.throws(
      () => assertCapturedRefusal(captureRefusal(wrongCodeError), wrongPlanExpectedRefusal, "faulty refusal code"),
      /full own error/u,
    )
    assert.throws(
      () => assertRefusal(renderPlan, wrongPlanExpectedRefusal, "succeeded call as refusal"),
      /succeeded/u,
    )
    const faultyErrors: readonly { readonly label: string; readonly make: () => Error }[] = [
      {
        label: "faulty refusal message",
        make: () =>
          faultyError((error) => {
            error.message = String(error.message).replace("render, not export", "export, not render")
          }),
      },
      {
        label: "faulty refusal suffix",
        make: () =>
          faultyError((error) => {
            error.message = `${String(error.message)}!`
          }),
      },
      {
        label: "faulty standard error name",
        make: () =>
          faultyError((error) => {
            error.name = "RefusalError"
          }),
      },
      {
        label: "faulty RPC error type",
        make: () =>
          faultyError((error) => {
            error.type = "declined"
          }),
      },
      {
        label: "non-enumerable RPC error type",
        make: () =>
          faultyError((error) => {
            Object.defineProperty(error, "type", { value: error.type, enumerable: false, configurable: true, writable: true })
          }),
      },
      {
        label: "faulty refusal next",
        make: () =>
          faultyError((error) => {
            ;(error.data as JsonRecord).next = "Wrong next step."
          }),
      },
      {
        label: "missing refusal next",
        make: () =>
          faultyError((error) => {
            delete (error.data as JsonRecord).next
          }),
      },
      {
        label: "unexpected refusal account",
        make: () =>
          faultyError((error) => {
            ;(error.data as JsonRecord).account = "default"
          }),
      },
      {
        label: "unexpected structured refusal field",
        make: () =>
          faultyError((error) => {
            ;(error.data as JsonRecord).retryAfterSec = 1
          }),
      },
      {
        label: "unexpected nested undefined refusal field",
        make: () =>
          faultyError((error) => {
            ;(error.data as JsonRecord).undefinedField = undefined
          }),
      },
      {
        label: "extra top-level error field",
        make: () =>
          faultyError((error) => {
            error.extra = true
          }),
      },
      {
        label: "extra top-level undefined error field",
        make: () =>
          faultyError((error) => {
            error.undefinedField = undefined
          }),
      },
      {
        label: "extra top-level non-enumerable error field",
        make: () =>
          faultyError((error) => {
            Object.defineProperty(error, "hidden", { value: true, enumerable: false, configurable: true })
          }),
      },
      {
        label: "extra top-level symbol error field",
        make: () =>
          faultyError((error) => {
            Object.defineProperty(error, Symbol("extra"), { value: true, enumerable: true, configurable: true })
          }),
      },
      {
        label: "extra top-level accessor error field",
        make: () =>
          faultyError((error) => {
            Object.defineProperty(error, "computed", { get: () => true, enumerable: true, configurable: true })
          }),
      },
      {
        label: "missing structured refusal data",
        make: () =>
          faultyError((error) => {
            error.data = null
          }),
      },
    ]
    for (const item of faultyErrors) {
      assert.throws(
        () => assertCapturedRefusal(captureRefusal(item.make()), wrongPlanExpectedRefusal, item.label),
        /full own error/u,
        item.label,
      )
    }

    // Faulty full commit responses, including every redaction warning and verification field, must fail the actual
    // response validator.
    const redactExpected = actionExpectations(layout, "redact").expectedAnswer
    assert.doesNotThrow(() => assertCommitAnswer(clone(redactExpected), redactExpected, "valid redaction response"))
    const faultyRedaction = (mutate: (answer: JsonRecord, result: JsonRecord, output: JsonRecord) => void): JsonRecord => {
      const answer = clone(redactExpected) as unknown as JsonRecord
      const output = answer.output as JsonRecord
      const result = output.result as JsonRecord
      mutate(answer, result, output)
      return answer
    }
    assert.throws(
      () =>
        assertCommitAnswer(
          faultyRedaction((_answer, result) => {
            ;(((result.details as JsonRecord).verification as JsonRecord)).verified = false
          }),
          redactExpected,
          "faulty redaction verification",
        ),
      /full commit response/u,
    )
    assert.throws(
      () =>
        assertCommitAnswer(
          faultyRedaction((_answer, result) => {
            ;(((result.details as JsonRecord).verification as JsonRecord)).matches_left = 42
          }),
          redactExpected,
          "faulty redaction matches_left",
        ),
      /full commit response/u,
    )
    assert.throws(
      () =>
        assertCommitAnswer(
          faultyRedaction((_answer, result) => {
            result.warnings = []
          }),
          redactExpected,
          "missing redaction warning",
        ),
      /full commit response/u,
    )
    assert.throws(
      () =>
        assertCommitAnswer(
          faultyRedaction((_answer, result) => {
            const firstOutput = (result.outputs as JsonRecord[])[0]
            if (firstOutput !== undefined) firstOutput.path = join(layout.workspace, "outputs", "wrong.pdf")
          }),
          redactExpected,
          "faulty redaction destination",
        ),
      /full commit response/u,
    )
    assert.throws(
      () =>
        assertCommitAnswer(
          faultyRedaction((_answer, _result, output) => {
            output.operation = "export:md"
          }),
          redactExpected,
          "faulty redaction operation",
        ),
      /full commit response/u,
    )

    // Faulty preview response also fails the actual preview validator.
    const renderExpected = actionExpectations(layout, "render").preview
    const faultyPreview = clone(renderPlan.value) as JsonRecord
    ;(faultyPreview.changes as string[]) = ["wrong change"]
    assert.throws(() => assertPreviewAnswer(faultyPreview, renderExpected, "faulty preview"), /preview response/u)
    assert.throws(
      () => assertPreviewAnswer({ ...(renderPlan.value as JsonRecord), planId: "" }, renderExpected, "empty planId"),
      /planId/u,
    )
    assert.ok(assertPreviewAnswer(renderPlan.value, renderExpected, "valid preview").length > 0)

    // Faulty bytes and tree observations fail the actual filesystem validators.
    const missing = snapshotTree(layout.workspace)
    const keepEntry = missing["notes/keep.txt"] as unknown as Record<string, unknown>
    const tampered = { ...missing, "notes/keep.txt": { ...keepEntry, sha256: "0".repeat(64) } } as unknown as TreeSnapshot
    assertTreeUnchanged(missing, missing, "valid tree baseline")
    assert.throws(() => assertTreeUnchanged(missing, tampered, "tampered control"), /changed/u)
    assert.throws(
      () => assertTreeDelta(snapshotTree(layout.workspace), snapshotTree(layout.workspace), { dirs: ["outputs"], files: {} }, "missing output control"),
      /do not equal/u,
    )
    assert.throws(
      () => assertTreeDelta(
        beforeWrongPlan,
        snapshotTree(layout.workspace),
        { dirs: [], files: { "outputs/fake.pdf": Buffer.from("wrong") } },
        "extra output control",
      ),
      /do not equal|missing/u,
    )
    const rootBaseline = snapshotTree(layout.workspace)
    const rootEntry = rootBaseline["."] as unknown as JsonRecord
    const wrongRootMode = {
      ...rootBaseline,
      ".": { ...rootEntry, mode: "0" },
    } as unknown as TreeSnapshot
    assert.throws(
      () => assertTreeDelta(rootBaseline, wrongRootMode, { dirs: [], files: {} }, "wrong root mode control"),
      /root stable metadata/u,
    )
    const wrongRootTimestamps = {
      ...rootBaseline,
      ".": { ...rootEntry, mtimeNs: "0", ctimeNs: "0" },
    } as unknown as TreeSnapshot
    assert.throws(
      () => assertTreeDelta(rootBaseline, wrongRootTimestamps, { dirs: [], files: {} }, "root timestamp control"),
      /root timestamps/u,
    )
    assertExactFiles(layout.workspace, { "notes/keep.txt": Buffer.from("synthetic note: keep\n") }, "valid exact bytes")
    assert.throws(
      () => assertExactFiles(layout.workspace, { "notes/keep.txt": Buffer.from("wrong bytes\n") }, "faulty exact bytes"),
      /bytes do not match/u,
    )

    // Ordered event proof rejects a spawn before permission, a missing permission event and a missing spawn.
    const readPermission = permissionEvent(1, "pdf.info", expectedResources("info"), readPermissionExpected)
    const readSpawn: BoundaryEvent = { kind: "spawn", args: ["info"], cwd: layout.workspace }
    assert.doesNotThrow(() =>
      assertOrderedPermissionBeforeSpawn([readPermission, readSpawn], 1, "pdf.info", expectedResources("info"), readPermissionExpected, "valid read order"),
    )
    assert.throws(
      () =>
        assertOrderedPermissionBeforeSpawn(
          [readSpawn, readPermission],
          1,
          "pdf.info",
          expectedResources("info"),
          readPermissionExpected,
          "spawn before permission control",
        ),
      /before completed permission/u,
    )
    assert.throws(
      () =>
        assertOrderedPermissionBeforeSpawn(
          [readSpawn],
          1,
          "pdf.info",
          expectedResources("info"),
          readPermissionExpected,
          "removed read permission control",
        ),
      /expected one completed permission event/u,
    )
    assert.throws(
      () =>
        assertOrderedPermissionBeforeSpawn(
          [readPermission],
          1,
          "pdf.info",
          expectedResources("info"),
          readPermissionExpected,
          "missing read spawn control",
        ),
      /expected one spawn event/u,
    )

    // Disposal observation controls: an extra fake subprocess attempt, a removed permission event or a changed
    // sibling file must fail the actual trace and tree validators.
    const attemptsBeforeReadDisposal = layout.boundary.attempts()
    const eventsBeforeReadDisposal = layout.boundary.events()
    const siblingBeforeReadDisposal = snapshotTree(layout.sibling)
    assertAttemptTrace(attemptsBeforeReadDisposal, expectedReadAttempts, layout.workspace, "valid read attempt trace")
    assertEventTrace(eventsBeforeReadDisposal, expectedReadEvents, layout.workspace, "valid read event trace")
    assert.throws(
      () =>
        assertAttemptTrace(
          [...attemptsBeforeReadDisposal, { target: layout.boundary.bin, args: ["--version"], cwd: process.cwd() }],
          expectedReadAttempts,
          layout.workspace,
          "extra disposal subprocess control",
        ),
      /complete attempt trace/u,
    )
    assert.throws(
      () =>
        assertEventTrace(
          eventsBeforeReadDisposal.filter((event) => event.kind !== "permission-complete"),
          expectedReadEvents,
          layout.workspace,
          "removed read permission trace control",
        ),
      /complete boundary trace/u,
    )
    const wrongTargetAttempts: readonly DispatchAttempt[] = [
      ...attemptsBeforeReadDisposal,
      { target: "/missing/disposal-target", args: ["--version"], cwd: process.cwd() },
    ]
    assert.throws(
      () => assertAttemptTrace(wrongTargetAttempts, expectedReadAttempts, layout.workspace, "wrong target disposal attempt control"),
      /complete attempt trace/u,
    )
    const wrongTargetEvents: readonly BoundaryEvent[] = [
      ...eventsBeforeReadDisposal,
      { kind: "spawn", target: "/missing/disposal-target", args: ["--version"], cwd: process.cwd() },
    ]
    assert.throws(
      () => assertEventTrace(wrongTargetEvents, expectedReadEvents, layout.workspace, "wrong target event control"),
      /complete boundary trace/u,
    )
    assert.throws(
      () => assertSpawnTrace([{ ...(infoRun.spawns[0] as DispatchAttempt), target: "/wrong/target" }], layout.boundary.bin, infoExpected.spawnArgs, infoExpected.cwd, layout.workspace, "wrong spawn target control"),
      /spawn target/u,
    )
    const validRegistration: RegistrationSnapshot = {
      toolNamespace: host.toolNamespace,
      tools: host.tools,
      rpcRegistrations: host.rpcRegistrations,
    }
    assertCompleteRegistration(validRegistration, Object.keys(manifest.methods).sort(), "valid registration")
    const originalRegistration = host.rpcRegistrations[0] as RegistrationSnapshot["rpcRegistrations"][number]
    const withRegistration = (mutate: (registration: RpcRegistration) => RpcRegistration): RegistrationSnapshot => ({
      ...validRegistration,
      rpcRegistrations: [mutate(originalRegistration)],
    })
    const registrationControls: readonly { readonly label: string; readonly snapshot: RegistrationSnapshot; readonly expected: RegExp }[] = [
      {
        label: "undeclared handler method control",
        snapshot: withRegistration((registration) => ({
          ...registration,
          handlerMethods: [...registration.handlerMethods, "undeclared_method"],
        })),
        expected: /undeclared/u,
      },
      {
        label: "undeclared definition method control",
        snapshot: withRegistration((registration) => ({
          ...registration,
          methodKeys: { ...registration.methodKeys, names: [...registration.methodKeys.names, "undeclared_method"] },
        })),
        expected: /undeclared/u,
      },
      {
        label: "undeclared handler key control",
        snapshot: withRegistration((registration) => ({
          ...registration,
          handlerKeys: { ...registration.handlerKeys, names: [...registration.handlerKeys.names, "undeclared_method"] },
        })),
        expected: /undeclared/u,
      },
      {
        label: "undeclared definition field control",
        snapshot: withRegistration((registration) => ({
          ...registration,
          definitionKeys: { ...registration.definitionKeys, names: [...registration.definitionKeys.names, "undeclared"] },
        })),
        expected: /undeclared/u,
      },
      {
        label: "undeclared symbol method control",
        snapshot: withRegistration((registration) => ({
          ...registration,
          methodKeys: { ...registration.methodKeys, symbols: ["Symbol(undeclared)"] },
        })),
        expected: /undeclared symbols/u,
      },
      {
        label: "wrong RPC identity control",
        snapshot: withRegistration((registration) => ({ ...registration, id: "other" })),
        expected: /RPC identity other != pdf/u,
      },
      {
        label: "wrong RPC prototype control",
        snapshot: withRegistration((registration) => ({ ...registration, handlersPrototype: "Array" })),
        expected: /handlersPrototype Array != Object/u,
      },
      {
        label: "wrong handler type control",
        snapshot: withRegistration((registration) => ({
          ...registration,
          handlerTypes: registration.handlerTypes.map((entry, index) =>
            index === 0 ? { ...entry, type: "undefined" } : entry,
          ),
        })),
        expected: /RPC handler types/u,
      },
    ]
    for (const control of registrationControls) {
      assert.throws(
        () => assertCompleteRegistration(control.snapshot, Object.keys(manifest.methods).sort(), control.label),
        control.expected,
        control.label,
      )
    }
    assert.throws(
      () =>
        assertCompleteRegistration(
          { ...validRegistration, toolNamespace: "other" },
          Object.keys(manifest.methods).sort(),
          "wrong tool namespace identity control",
        ),
      /tool namespace/u,
    )
    assert.throws(
      () =>
        assertCompleteRegistration(
          { ...validRegistration, tools: [...validRegistration.tools, "undeclared_tool"] },
          Object.keys(manifest.methods).sort(),
          "undeclared tool table control",
        ),
      /tool table/u,
    )
    const extraSiblingFile = {
      ...siblingBeforeReadDisposal,
      "disposal-spawn.txt": {
        path: "disposal-spawn.txt",
        type: "file",
        ino: "1",
        mode: "420",
        mtimeNs: "1",
        ctimeNs: "1",
        size: "4",
        sha256: "0".repeat(64),
      },
    } as unknown as TreeSnapshot
    assert.throws(
      () => assertTreeUnchanged(siblingBeforeReadDisposal, extraSiblingFile, "sibling disposal file control"),
      /changed/u,
    )

    assert.equal(manifest.sources.length, 0, "PDF has no events sources or cursors; cursor proofs are not applicable")
    assert.deepEqual(FIXTURE_REFERENCE.expectedEffects, {})
    readDisposeAttempts = layout.boundary.attempts()
    readDisposeEvents = layout.boundary.events()
    readDisposeWorkspace = snapshotTree(layout.workspace)
    readDisposeSibling = snapshotTree(layout.sibling)
  } finally {
    await host.dispose()
  }
  assert.ok(readDisposeAttempts !== undefined && readDisposeEvents !== undefined)
  assert.ok(readDisposeWorkspace !== undefined && readDisposeSibling !== undefined)
  assert.deepEqual(layout.boundary.attempts(), readDisposeAttempts, "read disposal changed boundary attempts")
  assert.equal(layout.boundary.attempts().length, 5, "only the five read/status calls spawned a boundary process")
  assertAttemptTrace(layout.boundary.attempts(), expectedReadAttempts, layout.workspace, "exact read/status attempts after disposal")
  assert.deepEqual(
    normalizeBoundaryEvents(layout.boundary.events(), layout.workspace),
    normalizeBoundaryEvents(readDisposeEvents, layout.workspace),
    "read disposal changed the event trace",
  )
  assertEventTrace(layout.boundary.events(), expectedReadEvents, layout.workspace, "complete read trace after disposal")
  assertTreeUnchanged(readDisposeWorkspace, snapshotTree(layout.workspace), "read disposal workspace")
  assertTreeUnchanged(readDisposeSibling, snapshotTree(layout.sibling), "read disposal sibling")
  assertTreeUnchanged(initialWorkspace, snapshotTree(layout.workspace), "read final workspace vs initial")
  assertTreeUnchanged(initialSibling, snapshotTree(layout.sibling), "read final sibling vs initial")
})
