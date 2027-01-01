/**
 * Test-only helpers for the programmatic PDF fixture proofs.
 *
 * Everything here runs in a disposable temporary root: synthetic PDF documents, a wrapper around the repository's
 * documented strict fake `darkline` CLI plus a parent-side `execFile` observer that records every attempted executable
 * dispatch, full tree snapshots, complete RPC registration tables and a faithful public `register` host harness over a
 * durable execution journal. No real Darkline binary, user file, account, provider, network service or model turn is
 * touched.
 */
import { execFileSync } from "node:child_process"
import { createRequire, syncBuiltinESMExports } from "node:module"
import { createHash } from "node:crypto"
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { evaluate, type AgentLike, type PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { createHostExecution, openExecutionJournal } from "@we-the-rebel-alliance/plugin-contract/execution"
import { createHostRegistration, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import {
  PDF_FIXTURE_EMAIL,
  PDF_FIXTURE_INPUTS,
  PDF_FIXTURE_MARKER,
  PDF_FIXTURE_STAMP,
} from "../conformance/synthetic-fixture.ts"

export const REPO_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
export const FAKE_DARKLINE = fileURLToPath(new URL("./fake-darkline.mjs", import.meta.url))

export const sha256 = (bytes: Buffer | string): string => createHash("sha256").update(bytes).digest("hex")

/** Build a deterministic synthetic two-page PDF from literal lines. */
export function syntheticPdf(lines: readonly string[]): Buffer {
  const stream = [
    "BT",
    "/F1 12 Tf",
    "72 720 Td",
    ...lines.flatMap((line, index) => (index === 0 ? [`(${line}) Tj`] : ["0 -20 Td", `(${line}) Tj`])),
    "ET",
  ].join("\n")
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ]
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n")]
  const offsets: number[] = [0]
  let offset = chunks[0]?.length ?? 0
  for (const object of objects) {
    offsets.push(offset)
    const bytes = Buffer.from(object)
    chunks.push(bytes)
    offset += bytes.length
  }
  const xref = [
    `xref\n0 ${offsets.length}\n0000000000 65535 f \n`,
    ...offsets.slice(1).map((position) => `${String(position).padStart(10, "0")} 00000 n \n`),
  ].join("")
  chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`))
  return Buffer.concat(chunks)
}

export interface FixtureLayout {
  readonly root: string
  readonly workspace: string
  readonly sibling: string
  readonly boundary: FakeBoundary
  readonly journalPath: string
  readonly sourcePdf: Buffer
  readonly siblingPdf: Buffer
}

export interface DispatchAttempt {
  readonly target: string
  readonly args: readonly string[]
  readonly cwd: string
}

export interface BoundaryEvent {
  readonly kind: string
  readonly target?: string | undefined
  readonly args?: readonly string[] | undefined
  readonly cwd?: string | undefined
  readonly callSeq?: number | undefined
  readonly sessionID?: string | undefined
  readonly action?: string | undefined
  readonly resources?: readonly string[] | undefined
  readonly decision?: "allow" | "deny" | undefined
  readonly allowed?: boolean | undefined
  readonly required?: boolean | undefined
  readonly effect?: "allow" | "ask" | "deny" | undefined
  readonly ruleEffect?: "allow" | "ask" | "deny" | undefined
}

export interface FakeBoundary {
  readonly bin: string
  readonly logPath: string
  readonly eventsPath: string
  readonly attempts: () => readonly DispatchAttempt[]
  readonly events: () => readonly BoundaryEvent[]
  readonly mark: () => number
}

/** Write the wrapper around the documented strict fake CLI that records every spawn before validation. */
export function writeFakeBoundary(root: string): FakeBoundary {
  const directory = join(root, "boundary")
  mkdirSync(directory, { recursive: true })
  const logPath = join(directory, "attempts.jsonl")
  const eventsPath = join(directory, "events.jsonl")
  writeFileSync(logPath, "")
  writeFileSync(eventsPath, "")
  const runner = join(directory, "wrapper.mjs")
  const nodePath = process.execPath
  const fakeScript = join(directory, "fake-darkline.cjs")
  writeFileSync(fakeScript, readFileSync(FAKE_DARKLINE, "utf8").replace("__WRITE_OUTPUTS__", "true"))
  writeFileSync(
    runner,
    [
      'import { spawnSync } from "node:child_process"',
      "const args = process.argv.slice(2)",
      `const child = spawnSync(${JSON.stringify(nodePath)}, [${JSON.stringify(fakeScript)}, ...args], { cwd: process.cwd(), stdio: "inherit" })`,
      "if (child.error) { console.error(String(child.error)); process.exit(1) }",
      "process.exit(child.status ?? 1)",
      "",
    ].join("\n"),
  )
  const bin = join(directory, "darkline")
  writeFileSync(bin, `#!/bin/sh\nexec ${JSON.stringify(nodePath)} ${JSON.stringify(runner)} "$@"\n`)
  chmodSync(bin, 0o755)
  const attempts = (): readonly DispatchAttempt[] =>
    readFileSync(logPath, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as DispatchAttempt)
  const events = (): readonly BoundaryEvent[] =>
    readFileSync(eventsPath, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as BoundaryEvent)
  return {
    bin,
    logPath,
    eventsPath,
    attempts,
    events,
    mark: () => {
      const text = readFileSync(logPath, "utf8")
      return text === "" ? 0 : text.split("\n").filter((line) => line.trim() !== "").length
    },
  }
}

/** Create one disposable primary workspace, sibling workspace, fake boundary and journal path. */
export function createFixtureLayout(root: string): FixtureLayout {
  const workspace = join(root, "workspace")
  const sibling = join(root, "sibling")
  mkdirSync(join(workspace, "notes"), { recursive: true })
  mkdirSync(sibling, { recursive: true })
  const sourcePdf = syntheticPdf([PDF_FIXTURE_MARKER, PDF_FIXTURE_EMAIL, "PAGES:2"])
  const diffPdf = syntheticPdf(["SYNTHETIC-PDF-DIFFERENT-236", "PAGES:2"])
  const siblingPdf = syntheticPdf(["SYNTHETIC-SIBLING-236", "PAGES:2"])
  writeFileSync(join(workspace, "fixture.pdf"), sourcePdf)
  writeFileSync(join(workspace, "fixture-diff.pdf"), diffPdf)
  writeFileSync(join(workspace, "notes", "keep.txt"), "synthetic note: keep\n")
  writeFileSync(join(sibling, "fixture.pdf"), siblingPdf)
  writeFileSync(join(sibling, "keep.txt"), "sibling note: keep\n")
  const journalPath = join(root, "journal", "execution.sqlite")
  mkdirSync(dirname(journalPath), { recursive: true })
  return {
    root,
    workspace,
    sibling,
    boundary: writeFakeBoundary(root),
    journalPath,
    sourcePdf,
    siblingPdf,
  }
}

export interface TreeEntry {
  readonly path: string
  readonly type: "dir" | "file" | "other"
  readonly ino: string
  readonly mode: string
  readonly mtimeNs: string
  readonly ctimeNs: string
  readonly size?: string | undefined
  readonly sha256?: string | undefined
}

export type TreeSnapshot = Readonly<Record<string, TreeEntry>>

/** Snapshot every entry beneath `root`, including the root directory itself. Metadata is bigint-exact as strings. */
export function snapshotTree(root: string): TreeSnapshot {
  const entries: Record<string, TreeEntry> = {}
  const record = (absolute: string, rel: string): void => {
    const stat = lstatSync(absolute, { bigint: true })
    const base = {
      path: rel,
      ino: stat.ino.toString(),
      mode: stat.mode.toString(),
      mtimeNs: stat.mtimeNs.toString(),
      ctimeNs: stat.ctimeNs.toString(),
    }
    if (stat.isSymbolicLink()) {
      entries[rel] = { ...base, type: "other" }
      return
    }
    if (stat.isDirectory()) {
      entries[rel] = { ...base, type: "dir" }
      for (const name of readdirSync(absolute).sort()) record(join(absolute, name), rel === "." ? name : `${rel}/${name}`)
      return
    }
    if (stat.isFile()) {
      const bytes = readFileSync(absolute)
      entries[rel] = { ...base, type: "file", size: stat.size.toString(), sha256: sha256(bytes) }
      return
    }
    entries[rel] = { ...base, type: "other" }
  }
  record(root, ".")
  return entries
}

export function treePaths(snapshot: TreeSnapshot): string[] {
  return Object.keys(snapshot).sort()
}

/** Compare two snapshots exactly including metadata; throws with a readable difference. */
export function assertTreeUnchanged(before: TreeSnapshot, after: TreeSnapshot, label: string): void {
  const beforeKeys = treePaths(before)
  const afterKeys = treePaths(after)
  if (JSON.stringify(beforeKeys) !== JSON.stringify(afterKeys)) {
    throw new Error(`${label}: tree entries changed from ${JSON.stringify(beforeKeys)} to ${JSON.stringify(afterKeys)}`)
  }
  for (const key of beforeKeys) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      throw new Error(`${label}: entry ${key} changed from ${JSON.stringify(before[key])} to ${JSON.stringify(after[key])}`)
    }
  }
}

export interface ExpectedAdded {
  readonly dirs: readonly string[]
  readonly files: Readonly<Record<string, Buffer>>
}

/** Verify the exact full tree delta: only the expected directories and files are added, existing entries unchanged. */
export function assertTreeDelta(
  before: TreeSnapshot,
  after: TreeSnapshot,
  expected: ExpectedAdded,
  label: string,
): void {
  const expectedPaths = new Set<string>([...treePaths(before), ...expected.dirs, ...Object.keys(expected.files)])
  const afterKeys = treePaths(after)
  if (JSON.stringify([...expectedPaths].sort()) !== JSON.stringify(afterKeys)) {
    throw new Error(`${label}: tree paths ${JSON.stringify(afterKeys)} do not equal expected ${JSON.stringify([...expectedPaths].sort())}`)
  }
  const expectedAdditions = expected.dirs.length + Object.keys(expected.files).length
  for (const key of treePaths(before)) {
    if (key === ".") {
      const beforeRoot = before[key]
      const afterRoot = after[key]
      if (beforeRoot === undefined || afterRoot === undefined) throw new Error(`${label}: workspace root entry is missing`)
      if (
        beforeRoot.path !== afterRoot.path ||
        beforeRoot.type !== afterRoot.type ||
        beforeRoot.ino !== afterRoot.ino ||
        beforeRoot.mode !== afterRoot.mode
      ) {
        throw new Error(`${label}: workspace root stable metadata changed`)
      }
      if (expectedAdditions === 0 && (beforeRoot.mtimeNs !== afterRoot.mtimeNs || beforeRoot.ctimeNs !== afterRoot.ctimeNs)) {
        throw new Error(`${label}: workspace root timestamps changed without expected additions`)
      }
      continue
    }
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      throw new Error(`${label}: pre-existing entry ${key} changed`)
    }
  }
  for (const dir of expected.dirs) {
    if (!dir.startsWith("outputs")) throw new Error(`${label}: expected directory ${dir} is outside the action output tree`)
    if (after[dir]?.type !== "dir") throw new Error(`${label}: expected directory ${dir} is missing`)
  }
  for (const [path, bytes] of Object.entries(expected.files)) {
    const entry = after[path]
    if (entry?.type !== "file") throw new Error(`${label}: expected file ${path} is missing`)
    if (entry.size !== String(bytes.length)) throw new Error(`${label}: ${path} size ${String(entry.size)} != ${bytes.length}`)
    if (entry.sha256 !== sha256(bytes)) throw new Error(`${label}: ${path} digest differs`)
  }
}

/** Read the actual workspace file bytes for exact comparison outside the snapshot hash. */
export function assertExactFiles(workspace: string, files: Readonly<Record<string, Buffer>>, label: string): void {
  for (const [path, expected] of Object.entries(files)) {
    const actual = readFileSync(join(workspace, path))
    if (!actual.equals(expected)) throw new Error(`${label}: ${path} bytes do not match the expected exact bytes`)
  }
}

/** Replace a private `.pdf-plugin-work-*` staging root in boundary arguments with `<stage>` for exact comparison. */
export function normalizeStageArgs(args: readonly string[], workspace: string): string[] {
  const pattern = new RegExp(`${workspace.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}/\\.pdf-plugin-work-[^/]+`, "gu")
  return args.map((arg) => arg.replace(pattern, "<stage>").split(workspace).join("<workspace>"))
}

export interface PackedEntry {
  readonly root: string
  readonly entry: string
  readonly digest: string
  readonly cleanup: () => void
}

/** Pack the repository package offline, extract it, byte-check the server entry and link the repo's dev dependencies. */
export function packPackedEntry(root: string): PackedEntry {
  mkdirSync(root, { recursive: true })
  const result = execFileSync(
    "npm",
    ["pack", "--json", "--ignore-scripts", "--offline", "--pack-destination", root],
    { cwd: REPO_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  )
  const packed = JSON.parse(result) as Array<{ readonly filename?: string }>
  const filename = packed[0]?.filename
  if (typeof filename !== "string") throw new Error(`npm pack answered no filename: ${result}`)
  const tarball = join(root, basename(filename))
  const extracted = join(root, "unpacked")
  mkdirSync(extracted)
  execFileSync("tar", ["-xzf", tarball, "-C", extracted], { encoding: "utf8" })
  const packageDir = join(extracted, "package")
  const entry = join(packageDir, "dist", "index.js")
  const repoEntry = join(REPO_ROOT, "dist", "index.js")
  if (!existsSync(entry) || statSync(entry).size === 0) throw new Error("the packed tarball has no dist/index.js")
  const digest = sha256(readFileSync(entry))
  if (digest !== sha256(readFileSync(repoEntry))) throw new Error("the packed entry does not match the committed bundle bytes")
  const pkg = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as {
    readonly exports?: Readonly<Record<string, string>>
    readonly files?: readonly string[]
  }
  if (pkg.exports?.["./server"] !== "./dist/index.js" || !pkg.files?.includes("dist")) {
    throw new Error("the packed package does not export ./dist/index.js as its server entry")
  }
  const nodeModules = join(packageDir, "node_modules")
  if (!existsSync(nodeModules)) execFileSync("ln", ["-s", join(REPO_ROOT, "node_modules"), nodeModules])
  return {
    root,
    entry,
    digest,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

export interface Asked {
  readonly sessionID: string
  readonly agent?: string | undefined
  readonly action: string
  readonly resources: readonly string[]
  readonly save?: readonly string[] | undefined
  readonly source?: unknown
}

export interface PermissionCheck {
  readonly callSeq: number | undefined
  readonly sessionID: string
  readonly agent?: string | undefined
  readonly action: string
  readonly resources: readonly string[]
  readonly source?: unknown
  readonly save?: readonly string[] | undefined
  readonly required: boolean
  readonly ruleEffect: "allow" | "ask" | "deny"
  readonly effect: "allow" | "ask" | "deny"
  readonly decision: "allow" | "deny"
  readonly allowed: boolean
  readonly metadata: unknown
}

export interface RequestRecord {
  readonly seq: number
  readonly method: string
  readonly input: unknown
  ok?: boolean | undefined
  code?: string | undefined
  message?: string | undefined
  spawns?: readonly DispatchAttempt[] | undefined
  checks?: readonly PermissionCheck[] | undefined
}

export interface OwnKeySnapshot {
  readonly names: readonly string[]
  readonly symbols: readonly string[]
}

export interface NamedType {
  readonly name: string
  readonly type: string
}

export interface RpcRegistration {
  readonly id: string | null
  readonly definitionKeys: OwnKeySnapshot
  readonly methodKeys: OwnKeySnapshot
  readonly eventKeys: OwnKeySnapshot
  readonly handlerKeys: OwnKeySnapshot
  readonly definitionPrototype: string
  readonly methodsPrototype: string
  readonly eventsPrototype: string
  readonly handlersPrototype: string
  readonly methodTypes: readonly NamedType[]
  readonly handlerTypes: readonly NamedType[]
  readonly declaredMethods: readonly string[]
  readonly handlerMethods: readonly string[]
  readonly dispatchMethods: readonly string[]
}

function ownKeySnapshot(value: unknown): OwnKeySnapshot {
  if ((typeof value !== "object" && typeof value !== "function") || value === null) return { names: [], symbols: [] }
  return {
    names: Object.getOwnPropertyNames(value).sort(),
    symbols: Object.getOwnPropertySymbols(value).map((symbol) => String(symbol)).sort(),
  }
}

function prototypeLabel(value: unknown): string {
  if (value === null) return "null"
  if (typeof value !== "object" && typeof value !== "function") return typeof value
  const prototype = Object.getPrototypeOf(value)
  if (prototype === null) return "null"
  if (prototype === Object.prototype) return "Object"
  if (prototype === Array.prototype) return "Array"
  return "Other"
}

function namedTypes(value: unknown): readonly NamedType[] {
  if ((typeof value !== "object" && typeof value !== "function") || value === null) return []
  return Object.getOwnPropertyNames(value)
    .sort()
    .map((name) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, name)
      const type =
        descriptor === undefined
          ? "missing"
          : "value" in descriptor
            ? typeof descriptor.value
            : "accessor"
      return { name, type }
    })
}

function objectOrEmpty(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export interface PdfFixtureHost {
  readonly rpc: (method: string, input: Readonly<Record<string, unknown>>) => Promise<unknown>
  readonly tool: (method: string, input: Readonly<Record<string, unknown>>) => Promise<unknown>
  readonly requests: readonly RequestRecord[]
  readonly asked: readonly Asked[]
  readonly permissionChecks: readonly PermissionCheck[]
  readonly tools: readonly string[]
  readonly toolNamespace: string | undefined
  readonly rpcRegistrations: readonly RpcRegistration[]
  readonly boundary: FakeBoundary
  readonly workspace: string
  readonly sibling: string
  setAnswer: (value: "allow" | "deny") => void
  addAgentRule: (rule: PermissionRule) => void
  dispose: () => Promise<void>
}

export function codeOf(error: unknown): string {
  const held = error as { readonly data?: { readonly code?: unknown }; readonly code?: unknown }
  if (typeof held?.data?.code === "string") return held.data.code
  if (typeof held?.code === "string") return held.code
  const message = error instanceof Error ? error.message : String(error)
  return /^([A-Z][A-Z0-9_]+):/u.exec(message)?.[1] ?? /"code":"([A-Z][A-Z0-9_]+)"/u.exec(message)?.[1] ?? "UNAVAILABLE"
}

let loadCount = 0

export interface OpenHostOptions {
  readonly entry: string
  readonly layout: FixtureLayout
  readonly options?: Readonly<Record<string, unknown>> | undefined
  readonly access: "all" | "ask-changes" | "read-only"
  readonly answer: "allow" | "deny"
}

/** Open the byte-checked packed PDF entry through the public setup and faithful contract registration harness. */
export async function openPdfFixtureHost(input: OpenHostOptions): Promise<PdfFixtureHost> {
  const agents: { id: string; permissions: PermissionRule[] }[] = [{ id: "build", permissions: [] }]
  const asked: Asked[] = []
  const permissionChecks: PermissionCheck[] = []
  const requests: RequestRecord[] = []
  const tools = new Map<
    string,
    {
      readonly name: string
      readonly options?: { readonly permission?: string; readonly namespace?: string; readonly codemode?: boolean }
      execute(input: unknown, context: unknown): Promise<{ readonly output: unknown }>
    }
  >()
  const hooks = new Set<(event: Record<string, unknown>) => void | Promise<void>>()
  let rpcMethods: Record<
    string,
    (raw: unknown, call: { readonly signal: AbortSignal; error(type: string, message: string, data?: unknown): Error }) => Promise<unknown>
  > = {}
  let answer = input.answer
  let currentCallSeq: number | undefined
  const storage = new Map<string, unknown>()
  const emitted: { readonly id: string; readonly event: string; readonly data: unknown }[] = []
  const rpcRegistrations: RpcRegistration[] = []
  let toolNamespace: string | undefined

  const layout = input.layout
  const journal = openExecutionJournal({ path: layout.journalPath })
  journal.recover()
  const execution = createHostExecution({
    journal,
    authorize(request) {
      return {
        operationId: `op:pdf-fixture:${request.method}:${request.planId ?? request.action ?? "call"}`,
        package: request.package,
        principal: { actor: { kind: "person", id: "person:pdf-fixture" } },
        credential: `credential:${request.account}`,
        policyVersion: "policy:pdf-fixture:1",
        authority: { access: "all", grantRev: 1 },
        authorityExpiresAt: 4_102_444_800_000,
        targets: { account: request.account, resource: request.action ?? "plugin" },
      }
    },
  })
  const registrar = createHostRegistration({
    execution,
    authenticateInvocation(request) {
      return {
        sessionID: request.claimedSessionID,
        agent: "build",
        consumer: request.claimedConsumer ?? "build",
        messageID: "msg_pdf_fixture",
      }
    },
  })

  const options = { access: input.access, ...(input.options ?? {}) }
  const context = {
    app: { version: "2.6.7" },
    location: { directory: layout.workspace, project: { directory: layout.workspace } },
    options,
    storage: {
      async get(key: string) {
        return storage.get(key)
      },
      async set(key: string, value: unknown) {
        storage.set(key, value)
      },
    },
    skill: {
      async transform(callback: (editor: { add(skill: unknown): void }) => void) {
        callback({ add: () => undefined })
        return { dispose: async () => undefined }
      },
    },
    agent: {
      async list() {
        return { data: agents as readonly AgentLike[] }
      },
      async get({ agentID }: { readonly agentID: string }) {
        return { data: { permissions: agents.find((agent) => agent.id === agentID)?.permissions ?? [] } }
      },
      async transform(callback: (editor: {
        list(): typeof agents
        update(id: string, change: (agent: { permissions: PermissionRule[] }) => void): void
      }) => void) {
        callback({
          list: () => agents,
          update(id, change) {
            const agent = agents.find((held) => held.id === id)
            if (agent !== undefined) change(agent)
          },
        })
        return { dispose: async () => undefined }
      },
    },
    tool: {
      async transform(callback: (editor: {
        namespace(value: { readonly name: string; readonly description: string }): void
        add(tool: {
          readonly name: string
          readonly options?: { readonly permission?: string; readonly namespace?: string; readonly codemode?: boolean }
          execute(input: unknown, context: unknown): Promise<{ readonly output: unknown }>
        }): void
        list(): { readonly id: string; readonly options?: { readonly permission?: string; readonly namespace?: string; readonly codemode?: boolean } }[]
        update(id: string, change: (tool: {
          readonly name: string
          readonly options?: { readonly permission?: string; readonly namespace?: string; readonly codemode?: boolean }
          execute(input: unknown, context: unknown): Promise<{ readonly output: unknown }>
        }) => void): void
      }) => void) {
        callback({
          namespace(value) {
            toolNamespace = value.name
          },
          add(tool) {
            tools.set(tool.name, tool)
          },
          list() {
            return [...tools.values()].map((tool) => ({
              id: tool.name,
              ...(tool.options === undefined ? {} : { options: tool.options }),
            }))
          },
          update(id, change) {
            const tool = tools.get(id)
            if (tool !== undefined) change(tool)
          },
        })
        return {
          async dispose() {
            tools.clear()
          },
        }
      },
    },
    session: {
      async get() {
        return { agent: "build", permissions: [] }
      },
    },
    permission: {
      async hook(name: string, callback: (event: Record<string, unknown>) => void | Promise<void>) {
        if (name !== "evaluate") return { dispose: async () => undefined }
        hooks.add(callback)
        return {
          dispose: async () => {
            hooks.delete(callback)
          },
        }
      },
      async assert(assertion: {
        readonly sessionID: string
        readonly agent?: string
        readonly action: string
        readonly resources: readonly string[]
        readonly metadata?: unknown
        readonly save?: readonly string[]
        readonly source?: unknown
      }) {
        asked.push({
          sessionID: assertion.sessionID,
          ...(assertion.agent === undefined ? {} : { agent: assertion.agent }),
          action: assertion.action,
          resources: [...assertion.resources],
          ...(assertion.save === undefined ? {} : { save: [...assertion.save] }),
          ...(assertion.source === undefined ? {} : { source: assertion.source }),
        })
        const agent = agents.find((held) => held.id === (assertion.agent ?? "build")) ?? agents[0]
        const rules = agent?.permissions ?? []
        let ruleEffect: "allow" | "ask" | "deny" = "allow"
        let effect: "allow" | "ask" | "deny" = "allow"
        let required = false
        let allowed = false
        let decision: "allow" | "deny" = "deny"
        const metadata = assertion.metadata
        try {
          for (const resource of assertion.resources.length === 0 ? ["*"] : assertion.resources) {
            const found = evaluate(rules, assertion.action, resource)
            if (found === "deny") {
              ruleEffect = "deny"
              effect = "deny"
              throw new Error(`Permission denied: ${assertion.action}`)
            }
            if (found === "ask") {
              ruleEffect = "ask"
              effect = "ask"
            }
          }
          required = typeof metadata === "object" && metadata !== null && (metadata as { readonly required?: unknown }).required === true
          if (required) effect = "ask"
          const event: Record<string, unknown> = {
            sessionID: assertion.sessionID,
            ...(assertion.agent === undefined ? {} : { agent: assertion.agent }),
            action: assertion.action,
            resources: [...assertion.resources],
            effect,
            ...(metadata === undefined ? {} : { metadata }),
            ...(assertion.source === undefined ? {} : { source: assertion.source }),
          }
          for (const hook of [...hooks]) await hook(event)
          effect = event.effect as "allow" | "ask" | "deny"
          if (effect === "deny") throw new Error(`Permission denied: ${assertion.action}`)
          if (effect === "ask") {
            decision = answer
            if (answer === "deny") throw new Error(`Permission denied: ${assertion.action}`)
          } else {
            decision = "allow"
          }
          allowed = true
        } finally {
          permissionChecks.push({
            callSeq: currentCallSeq,
            sessionID: assertion.sessionID,
            ...(assertion.agent === undefined ? {} : { agent: assertion.agent }),
            action: assertion.action,
            resources: [...assertion.resources],
            ...(assertion.source === undefined ? {} : { source: assertion.source }),
            ...(assertion.save === undefined ? {} : { save: [...assertion.save] }),
            required,
            ruleEffect,
            effect,
            decision,
            allowed,
            metadata,
          })
          appendFileSync(
            layout.boundary.eventsPath,
            `${JSON.stringify({
              kind: "permission-complete",
              callSeq: currentCallSeq,
              sessionID: assertion.sessionID,
              action: assertion.action,
              resources: [...assertion.resources],
              decision,
              allowed,
              required,
              effect,
              ruleEffect,
            })}\n`,
          )
        }
      },
      async list() {
        return []
      },
      async reply() {
        return undefined
      },
    },
    rpc: {
      async register(definition: unknown, handlers: unknown) {
        const held = definition as { readonly id?: unknown; readonly methods?: unknown; readonly events?: unknown } | null
        const rpcID = typeof held?.id === "string" ? held.id : null
        const definitionMethods = objectOrEmpty(held?.methods)
        const definitionEvents = objectOrEmpty(held?.events)
        const table = objectOrEmpty(handlers) as Record<
          string,
          (raw: unknown, call: { readonly signal: AbortSignal; error(type: string, message: string, data?: unknown): Error }) => Promise<unknown>
        >
        const handlerNames = ownKeySnapshot(handlers).names
        const functionHandlers = handlerNames.flatMap((method) => {
          const handler = table[method]
          return typeof handler === "function" ? [[method, handler] as const] : []
        })
        const handlerMethods = functionHandlers.map(([method]) => method)
        const registration: RpcRegistration = {
          id: rpcID,
          definitionKeys: ownKeySnapshot(definition),
          methodKeys: ownKeySnapshot(definitionMethods),
          eventKeys: ownKeySnapshot(definitionEvents),
          handlerKeys: ownKeySnapshot(handlers),
          definitionPrototype: prototypeLabel(definition),
          methodsPrototype: prototypeLabel(definitionMethods),
          eventsPrototype: prototypeLabel(definitionEvents),
          handlersPrototype: prototypeLabel(handlers),
          methodTypes: namedTypes(definitionMethods),
          handlerTypes: namedTypes(handlers),
          declaredMethods: [...ownKeySnapshot(definitionMethods).names],
          handlerMethods,
          dispatchMethods: [...handlerMethods],
        }
        rpcRegistrations.push(registration)
        rpcMethods = Object.fromEntries(functionHandlers)
        return {
          events: {
            async emit(event: string, data: unknown) {
              emitted.push({ id: rpcID ?? "", event, data })
            },
          },
          async dispose() {
            rpcMethods = {}
          },
        }
      },
    },
  } as unknown as RegisterContext

  const childProcess = createRequire(import.meta.url)("node:child_process") as {
    execFile: (...args: unknown[]) => unknown
  }
  const originalExecFile = childProcess.execFile
  const patchedExecFile = function (this: unknown, file: unknown, ...rest: unknown[]): unknown {
    const args = Array.isArray(rest[0]) ? (rest[0] as unknown[]).map(String) : []
    const rawOptions = Array.isArray(rest[0]) ? rest[1] : rest[0]
    const cwd =
      typeof rawOptions === "object" && rawOptions !== null && "cwd" in rawOptions && typeof (rawOptions as { cwd?: unknown }).cwd === "string"
        ? (rawOptions as { cwd: string }).cwd
        : process.cwd()
    const target = typeof file === "string" ? file : file instanceof URL ? file.href : String(file)
    // Record every attempted executable dispatch synchronously in the parent, including missing or wrong targets.
    appendFileSync(layout.boundary.logPath, `${JSON.stringify({ target, args: [...args], cwd })}\n`)
    appendFileSync(layout.boundary.eventsPath, `${JSON.stringify({ kind: "spawn", target, args: [...args], cwd })}\n`)
    return originalExecFile.apply(this, [file, ...rest])
  }
  let restoredObserver = false
  const restoreObserver = (): void => {
    if (restoredObserver) return
    restoredObserver = true
    childProcess.execFile = originalExecFile
    syncBuiltinESMExports()
  }
  childProcess.execFile = patchedExecFile
  syncBuiltinESMExports()
  let pluginModule: {
    readonly default?: {
      readonly id: string
      setup(context: unknown, hostRegister: unknown): Promise<(() => Promise<void>) | undefined> | (() => Promise<void>) | undefined
    }
  }
  let disposeSetup: (() => Promise<void>) | undefined
  try {
    pluginModule = (await import(`${pathToFileURL(input.entry).href}?open=${++loadCount}`)) as typeof pluginModule
    const plugin = pluginModule.default
    if (plugin === undefined) throw new Error("the packed entry exports no default plugin")
    disposeSetup = await plugin.setup(context, registrar.register)
  } catch (error) {
    restoreObserver()
    journal.close()
    throw error
  }
  let disposed = false

  const invoke = async (kind: "rpc" | "tool", method: string, input: Readonly<Record<string, unknown>>): Promise<unknown> => {
    const snapshot = JSON.parse(JSON.stringify(input)) as unknown
    const record: {
      seq: number
      method: string
      input: unknown
      ok?: boolean
      code?: string
      message?: string
      spawns?: readonly DispatchAttempt[]
      checks?: readonly PermissionCheck[]
    } = { seq: requests.length, method, input: snapshot }
    requests.push(record)
    const checkStart = permissionChecks.length
    const spawnStart = layout.boundary.mark()
    currentCallSeq = record.seq
    const assertUnchanged = (): void => {
      if (JSON.stringify(input) !== JSON.stringify(snapshot)) {
        throw new Error(`caller input was mutated by ${method}`)
      }
    }
    try {
      if (kind === "rpc") {
        const handler = rpcMethods[method]
        if (handler === undefined) throw new Error(`missing RPC method ${method}`)
        const result = await handler(
          { sessionID: "ses_pdf_fixture", input },
          {
            signal: new AbortController().signal,
            error(type: string, message: string, data?: unknown) {
              return Object.assign(new Error(message), { type, data })
            },
          },
        )
        if (result instanceof Error) throw result
        assertUnchanged()
        record.ok = true
        return result
      }
      const tool = tools.get(method)
      if (tool === undefined) throw new Error(`missing tool ${method}`)
      const result = await tool.execute(input, {
        sessionID: "ses_pdf_fixture",
        agent: "build",
        messageID: "msg_pdf_fixture",
        id: `call_${record.seq}`,
        signal: new AbortController().signal,
        progress: async () => undefined,
        codemode: false,
      })
      assertUnchanged()
      record.ok = true
      return result.output
    } catch (error) {
      assertUnchanged()
      record.ok = false
      record.code = codeOf(error)
      record.message = error instanceof Error ? error.message : String(error)
      throw error
    } finally {
      currentCallSeq = undefined
      record.spawns = layout.boundary.attempts().slice(spawnStart)
      record.checks = permissionChecks.slice(checkStart)
    }
  }

  return {
    rpc: (method, callInput) => invoke("rpc", method, callInput),
    tool: (method, callInput) => invoke("tool", method, callInput),
    requests,
    asked,
    permissionChecks,
    get tools() {
      return [...tools.keys()].sort()
    },
    toolNamespace,
    rpcRegistrations,
    boundary: layout.boundary,
    workspace: layout.workspace,
    sibling: input.layout.sibling,
    setAnswer(value) {
      answer = value
    },
    addAgentRule(rule) {
      const agent = agents.find((held) => held.id === "build")
      if (agent === undefined) throw new Error("the support host has no build agent")
      agent.permissions.push(rule)
    },
    async dispose() {
      if (disposed) return
      disposed = true
      try {
        if (typeof disposeSetup === "function") await disposeSetup()
      } finally {
        restoreObserver()
        journal.close()
      }
    },
  }
}

/** The exact read and preview fixture inputs from the public conformance module. */
export const fixtureInputs = PDF_FIXTURE_INPUTS
export const FIXTURE_TEXT = { marker: PDF_FIXTURE_MARKER, email: PDF_FIXTURE_EMAIL, stamp: PDF_FIXTURE_STAMP }
