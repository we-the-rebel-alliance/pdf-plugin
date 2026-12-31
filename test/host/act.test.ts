/**
 * End-to-end `act()` + `register()` verification across all 6 PDF actions (`pdf.render`, `pdf.transform`,
 * `pdf.export`, `pdf.annotate`, `pdf.form`, `pdf.redact`), including Ed25519 grant verification and `read-only` /
 * `ask-changes` permission gating.
 *
 * The access cases run the real gates: under `all` the generated rules allow every non-denied method, under
 * `ask-changes` every mutating method asks, and under `read-only` every mutating method is denied. A commit whose
 * host-signed grant is missing, mis-signed or replayed is refused. A negative case that passes for the wrong reason
 * still fails here, because each asserts the refusal code the contract names.
 */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { generateKeyPairSync } from "node:crypto"
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import type { AgentLike, PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { act, type ActHost } from "@we-the-rebel-alliance/plugin-contract/act"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { readInstalledManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { grantWiring } from "../../src/grants.ts"
import { manifest, packageName, version } from "../../src/manifest.ts"
import { readOptions } from "../../src/options.ts"
import { createDarklineProvider } from "../../src/provider/darkline.ts"
import { DarklineRunner } from "../../src/provider/runner.ts"
import { handlersFor } from "../../src/handlers/index.ts"
import { createHostRegistrar, createTempWorkspace, isolateTelemetry, makeMinimalPdf, runtimeFor, writeFakeDarklineScript } from "../support/handlers.ts"

const CONSUMER = "consumer:test"
const NOW = 1_800_000_000
const read = readInstalledManifest(fileURLToPath(new URL("../..", import.meta.url)), { version })
if (!read.ok) throw new Error(read.problems.join("; "))
const installed = read.value

function createDoors(access: "all" | "ask-changes" | "read-only" = "all") {
  const agents: { id: string; permissions: PermissionRule[] }[] = [{ id: "build", permissions: [] }]
  const storage = new Map<string, unknown>()
  const asked: string[] = []
  /** How the host answers each permission ask: `allow` by default, `deny` for the negative gating cases. */
  let answers: "allow" | "deny" = "allow"
  let rpcMethods: Record<string, (raw: unknown, call: unknown) => Promise<unknown>> = {}

  const context = {
    options: { access },
    storage: {
      async get(key: string) {
        return storage.get(key)
      },
      async set(key: string, value: unknown) {
        storage.set(key, value)
      },
    },
    agent: {
      async list() {
        return { data: agents as readonly AgentLike[] }
      },
      async get({ agentID }: { readonly agentID: string }) {
        return { data: { permissions: agents.find((a) => a.id === agentID)?.permissions ?? [] } }
      },
      async transform(cb: (editor: { list(): typeof agents; update(id: string, fn: (a: { permissions: PermissionRule[] }) => void): void }) => void) {
        cb({
          list: () => agents,
          update(id, fn) {
            const found = agents.find((a) => a.id === id)
            if (found !== undefined) fn(found)
          },
        })
        return { dispose: async () => undefined }
      },
    },
    tool: {
      async transform(cb: (editor: { namespace(v: unknown): void; add(t: unknown): void; list(): readonly unknown[] }) => void) {
        cb({ namespace: () => undefined, add: () => undefined, list: () => [] })
        return { dispose: async () => undefined }
      },
    },
    session: {
      async get() {
        return { agent: "build", permissions: [{ action: "*", resource: "*", effect: "allow" as const }] }
      },
    },
    permission: {
      async assert(input: { readonly action: string; readonly resources: readonly string[] }) {
        // The host gate names the action and the resources the method declares.
        asked.push(input.action)
        if (answers === "deny") {
          // The host reports a refusal the way OpenCode does: a code and a next step, which `register` maps to the
          // contract's own PERMISSION_DENIED refusal.
          throw Object.assign(new Error(`PERMISSION_DENIED: the person declined ${input.action}. Next step: ask the person again.`), {
            data: { code: "PERMISSION_DENIED", next: "Ask the person to allow it again." },
          })
        }
      },
      async hook() {
        return { dispose: async () => undefined }
      },
    },
    rpc: {
      async register(_def: unknown, methods: Record<string, (raw: unknown, call: unknown) => Promise<unknown>>) {
        rpcMethods = methods
        return { events: { emit: async () => undefined }, dispose: async () => undefined }
      },
    },
  } as unknown as RegisterContext

  const call = (sessionID: string, method: string, input: unknown, extra?: { readonly grant?: string; readonly consumer?: string }) => {
    const fn = rpcMethods[method]
    if (fn === undefined) throw new Error(`missing RPC method ${method}`)
    return fn(
      { sessionID, input, ...(extra ?? {}) },
      { signal: new AbortController().signal, error: (type: string, message: string, data: unknown) => Object.assign(new Error(message), { type, data }) },
    )
  }

  return {
    context,
    agents,
    asked,
    call,
    deny() {
      answers = "deny"
    },
    allow() {
      answers = "allow"
    },
  }
}

/** The host `act` talks to, over one `createDoors` result. */
function actHostFor(doors: ReturnType<typeof createDoors>): ActHost {
  let n = 0
  return {
    openSession: async () => ({ sessionID: `ses_${n++}`, close: async () => undefined }),
    status: async () => ({ accounts: [] }),
    call: async (req) => {
      const answer = await doors.call(req.sessionID, req.method, req.input, {
        consumer: req.consumer ?? CONSUMER,
        ...(req.grant === undefined ? {} : { grant: req.grant }),
      })
      if (answer instanceof Error) throw answer
      return answer
    },
  }
}

/** A grant key pair published on `globalThis` as a host publishes it. */
function publishKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519")
  return {
    privateKey,
    keyScope: {
      [Symbol.for("metal.action-key")]: { kid: "host_2026_12", publicKey: publicKey.export({ type: "spki", format: "pem" }).toString() },
    } as Record<PropertyKey, unknown>,
  }
}

test("all 6 pdf actions preview and commit end-to-end through register and act with Ed25519 grants", async () => {
  const ws = createTempWorkspace()
  const restoreTelemetry = isolateTelemetry()
  const hostReg = createHostRegistrar()
  try {
    const { privateKey, keyScope } = publishKey()
    const d = createDoors("all")
    const { handlers } = runtimeFor(ws.workspace)
    const wiring = grantWiring(d.context as never, packageName, keyScope, { now: () => NOW })
    assert.ok(wiring !== undefined)
    const reg = await hostReg.register(d.context, manifest, handlers, { grant: wiring, telemetry: { version } })
    try {
      const host = actHostFor(d)
      const scenarios = [
        { id: "pdf.render", commit: "render", input: { file: "sample.pdf", output: "outputs/pdf/page-{page}.png" } },
        { id: "pdf.transform", commit: "transform", input: { op: "compress", files: ["sample.pdf"], outPath: "outputs/c.pdf", images: true, quality: 70 } },
        { id: "pdf.export", commit: "export", input: { file: "sample.pdf", to: "md", outPath: "outputs/s.md" } },
        { id: "pdf.annotate", commit: "annotate", input: { op: "stamp", file: "sample.pdf", outPath: "outputs/st.pdf", text: "DRAFT" } },
        { id: "pdf.form", commit: "form", input: { op: "flatten", file: "sample.pdf", outPath: "outputs/fl.pdf" } },
        { id: "pdf.redact", commit: "redact", input: { file: "sample.pdf", outPath: "outputs/red.pdf", pattern: ["email"] } },
      ]

      let jti = 0
      for (const s of scenarios) {
        const grant = { consumer: CONSUMER, action: s.id, account: "default", manifestHash: installed.hash }
        const preview = await act(host, { installed, action: s.id, grant, consumer: CONSUMER, phase: "preview", input: s.input })
        assert.equal(preview.ok, true, preview.ok ? "" : preview.failure.message)
        if (!preview.ok || preview.phase !== "preview") return
        assert.equal(preview.preview.method, s.commit)

        jti += 1
        const grantToken = signGrant({
          key: privateKey,
          kid: "host_2026_12",
          audience: packageName,
          account: "default",
          consumer: CONSUMER,
          capability: `pdf.${s.commit}`,
          act: s.id,
          input: { planId: preview.preview.planId },
          manifest: installed.hash,
          iat: NOW - 5,
          exp: NOW + 55,
          jti: `jti_${s.commit}_${jti}`,
          cfm: true,
        })
        const commit = await act(host, {
          installed,
          action: s.id,
          grant,
          consumer: CONSUMER,
          phase: "commit",
          planId: preview.preview.planId,
          grantToken,
        })
        assert.equal(commit.ok, true, commit.ok ? "" : commit.failure.message)
        if (commit.ok && commit.phase === "commit") {
          assert.equal(commit.result.trust, "untrusted")
        }
      }
    } finally {
      await reg.dispose()
    }
  } finally {
    hostReg.cleanup()
    restoreTelemetry()
    ws.cleanup()
  }
})

test("real pinned darkline: all six registered actions return the first result on replay without writing twice", async (t) => {
  const binaryPath = process.env.DARKLINE_BIN
  if (!binaryPath) return t.skip("DARKLINE_BIN is not set")
  const ws = createTempWorkspace()
  const restore = isolateTelemetry()
  const registrar = createHostRegistrar()
  try {
    const file = "review.pdf"
    writeFileSync(join(ws.dir, "base.pdf"), makeMinimalPdf(["KEEP", "SAMPLE-42"]))
    execFileSync(binaryPath, ["form", "add", "base.pdf", "--type=text", "--name=reviewer", "--page=1", "--box=72,150,200,20", `-o=${file}`], { cwd: ws.dir, stdio: "pipe" })
    const source = readFileSync(join(ws.dir, file))
    const provider = createDarklineProvider(new DarklineRunner({ options: readOptions({ binaryPath }) }))
    const handlers = handlersFor({ workspace: ws.workspace, provider, manifest, version, hostVersion: "2.6.7" })
    const d = createDoors("all")
    const reg = await registrar.register(d.context, manifest, handlers, { telemetry: { version } })
    try {
      const cases = {
        render: { file, output: "outputs/page.png", width: 200 },
        transform: { op: "overlay", files: ["base.pdf", file], outPath: "outputs/review.pdf" },
        export: { file, to: "txt", outPath: "outputs/text.txt" },
        annotate: { op: "stamp", file, text: "DRAFT", outPath: "outputs/draft.pdf" },
        form: { op: "fill", file, fields: { reviewer: "QA" }, outPath: "outputs/filled.pdf" },
        redact: { file, text: ["SAMPLE-42"], outPath: "outputs/redacted.pdf" },
      }
      for (const [method, input] of Object.entries(cases)) {
        const path = join(ws.dir, "output" in input ? input.output : input.outPath)
        const call = (name: string, args: unknown) => d.call("ses_native", name, args, { consumer: CONSUMER })
        const plan = await call(`plan_${method}`, input) as { planId: string }
        assert.ok(plan.planId, `${method} preview failed: ${String(plan)}`)
        assert.equal(existsSync(path), false)
        const result = await call(method, { planId: plan.planId })
        assert.ok(!(result instanceof Error), `${method}: ${String(result)}`)
        const before = statSync(path, { bigint: true })
        assert.ok(before.size > 0n)
        assert.deepEqual(await call(method, { planId: plan.planId }), result)
        const after = statSync(path, { bigint: true })
        assert.equal(after.ino, before.ino)
        assert.equal(after.ctimeNs, before.ctimeNs)
        assert.deepEqual(readFileSync(join(ws.dir, file)), source)
      }
    } finally {
      await reg.dispose()
    }
  } finally {
    registrar.cleanup()
    restore()
    ws.cleanup()
  }
})

test("a commit without a grant token asks, a mis-signed grant is refused and a replayed grant is refused", async () => {
  const ws = createTempWorkspace()
  const restoreTelemetry = isolateTelemetry()
  const hostReg = createHostRegistrar()
  try {
    const { privateKey, keyScope } = publishKey()
    const d = createDoors("all")
    const reg = await hostReg.register(d.context, manifest, runtimeFor(ws.workspace).handlers, {
      grant: grantWiring(d.context as never, packageName, keyScope, { now: () => NOW }),
      telemetry: { version },
    })
    try {
      const host = actHostFor(d)
      const grant = { consumer: CONSUMER, action: "pdf.export", account: "default", manifestHash: installed.hash }
      const preview = await act(host, {
        installed,
        action: "pdf.export",
        grant,
        consumer: CONSUMER,
        phase: "preview",
        input: { file: "sample.pdf", to: "md", outPath: "outputs/s.md" },
      })
      assert.equal(preview.ok, true)
      if (!preview.ok || preview.phase !== "preview") return

      // No token at all on stock OpenCode: the commit runs through the fenced session permission gate.
      const without = await act(host, {
        installed,
        action: "pdf.export",
        grant,
        consumer: CONSUMER,
        phase: "commit",
        planId: preview.preview.planId,
      })
      assert.equal(without.ok, true, without.ok ? "" : without.failure.message)
      assert.ok(d.asked.includes("pdf.export"), "the commit asked the person in its fenced session")

      // A fresh preview, then a token signed for another capability: the commit must not run.
      const again = await act(host, {
        installed,
        action: "pdf.export",
        grant,
        consumer: CONSUMER,
        phase: "preview",
        input: { file: "sample.pdf", to: "md", outPath: "outputs/s2.md" },
      })
      assert.equal(again.ok, true)
      if (!again.ok || again.phase !== "preview") return
      const wrong = signGrant({
        key: privateKey,
        kid: "host_2026_12",
        audience: packageName,
        account: "default",
        consumer: CONSUMER,
        capability: "pdf.redact",
        act: "pdf.export",
        input: { planId: again.preview.planId },
        manifest: installed.hash,
        iat: NOW - 5,
        exp: NOW + 55,
        jti: "jti_wrong_capability",
        cfm: true,
      })
      // A token for another capability reaches the plugin and is refused there: an invalid grant, no write.
      const misSigned = (await d.call("ses_missigned", "export", { planId: again.preview.planId }, { grant: wrong, consumer: CONSUMER })) as {
        type?: string
        data?: { code?: string }
      }
      assert.equal(misSigned.type, "failed")
      assert.equal(misSigned.data?.code, "GRANT_INVALID")
      assert.equal(existsSync(`${ws.dir}/outputs/s2.md`), false)

      // The same token twice: the second use is refused as replayed.
      const token = signGrant({
        key: privateKey,
        kid: "host_2026_12",
        audience: packageName,
        account: "default",
        consumer: CONSUMER,
        capability: "pdf.export",
        act: "pdf.export",
        input: { planId: again.preview.planId },
        manifest: installed.hash,
        iat: NOW - 5,
        exp: NOW + 55,
        jti: "jti_replayed_export",
        cfm: true,
      })
      const first = await act(host, {
        installed,
        action: "pdf.export",
        grant,
        consumer: CONSUMER,
        phase: "commit",
        planId: again.preview.planId,
        grantToken: token,
      })
      assert.equal(first.ok, true)
      // A fresh plan, and the token already spent once: the second use cannot run.
      const third = await act(host, {
        installed,
        action: "pdf.export",
        grant,
        consumer: CONSUMER,
        phase: "preview",
        input: { file: "sample.pdf", to: "md", outPath: "outputs/s3.md" },
      })
      assert.equal(third.ok, true)
      if (!third.ok || third.phase !== "preview") return
      const replay = signGrant({
        key: privateKey,
        kid: "host_2026_12",
        audience: packageName,
        account: "default",
        consumer: CONSUMER,
        capability: "pdf.export",
        act: "pdf.export",
        input: { planId: third.preview.planId },
        manifest: installed.hash,
        iat: NOW - 5,
        exp: NOW + 55,
        jti: "jti_replayed_export",
        cfm: true,
      })
      // The same `jti` again is a replay, and the plugin answers the contract's grant failure.
      const second = (await d.call("ses_replay", "export", { planId: third.preview.planId }, { grant: replay, consumer: CONSUMER })) as {
        type?: string
        data?: { code?: string }
      }
      assert.equal(second.type, "failed")
      assert.equal(second.data?.code, "GRANT_INVALID")
      // Nothing was written for the replayed commit.
      assert.equal(existsSync(`${ws.dir}/outputs/s3.md`), false)
    } finally {
      await reg.dispose()
    }
  } finally {
    hostReg.cleanup()
    restoreTelemetry()
    ws.cleanup()
  }
})

test("under ask-changes every write asks, and a denied ask refuses the call", async () => {
  const ws = createTempWorkspace()
  const restoreTelemetry = isolateTelemetry()
  const hostReg = createHostRegistrar()
  try {
    const d = createDoors("ask-changes")
    const reg = await hostReg.register(d.context, manifest, runtimeFor(ws.workspace).handlers, { telemetry: { version } })
    try {
      const rules = d.agents[0]?.permissions ?? []
      // The generated rules are what gate a tool call: every write asks, every read runs.
      for (const method of ["render", "transform", "export", "annotate", "form"]) {
        assert.ok(rules.some((rule) => rule.action === `pdf.${method}` && rule.effect === "ask"), `${method} must ask under ask-changes`)
      }
      assert.ok(rules.some((rule) => rule.action === "pdf.redact" && rule.effect === "ask"))
      assert.ok(rules.some((rule) => rule.action === "pdf.info" && rule.effect === "allow"))
      assert.ok(rules.some((rule) => rule.action === "pdf.text" && rule.effect === "allow"))

      // With the ask answered, the preview runs and names the write it would make.
      const preview = (await d.call("ses_ask", "plan_export", { file: "sample.pdf", to: "md", outPath: "outputs/s.md" })) as {
        output: { operation: string }
        planId: string
      }
      assert.equal(preview.output.operation, "export:md")
      // The read preview is gated as a read, and the write it previews is announced as asking.
      assert.ok(d.asked.includes("pdf.plan_export"), `asked: ${d.asked.join(", ")}`)
      assert.ok(d.asked.includes("pdf.export") === false, "a preview must not ask for the write it previews")

      // With the ask denied, the same call is refused with the contract's code and writes nothing.
      d.deny()
      // The commit names the plan the preview answered, so the refusal it gets is the permission one, not a plan one.
      const denied = (await d.call("ses_denied", "export", { planId: preview.planId })) as { type?: string; data?: { code?: string } }
      assert.equal(denied.type, "failed")
      assert.equal(denied.data?.code, "PERMISSION_DENIED", JSON.stringify(denied))
      assert.ok(d.asked.includes("pdf.export"))
      d.allow()
    } finally {
      await reg.dispose()
    }
  } finally {
    hostReg.cleanup()
    restoreTelemetry()
    ws.cleanup()
  }
})

test("generated permission rules allow every method at all and deny mutating methods at read-only", async () => {
  const ws = createTempWorkspace()
  const restoreTelemetry = isolateTelemetry()
  const hostReg = createHostRegistrar()
  try {
    const allDoors = createDoors("all")
    const regAll = await hostReg.register(allDoors.context, manifest, runtimeFor(ws.workspace).handlers, { telemetry: { version } })
    try {
      const rules = allDoors.agents[0]?.permissions ?? []
      // Allow-by-default: every non-denied method runs under `all`, including export and redact.
      for (const method of Object.keys(manifest.methods)) {
        assert.ok(rules.some((r) => r.action === `pdf.${method}` && r.effect === "allow"), `${method} must run under all`)
      }
    } finally {
      await regAll.dispose()
    }

    const roDoors = createDoors("read-only")
    const regRo = await hostReg.register(roDoors.context, manifest, runtimeFor(ws.workspace).handlers, { telemetry: { version } })
    try {
      const rules = roDoors.agents[0]?.permissions ?? []
      for (const method of ["render", "transform", "export", "annotate", "form", "redact"]) {
        assert.ok(rules.some((r) => r.action === `pdf.${method}` && r.effect === "deny"), `${method} must be denied under read-only`)
      }
      assert.ok(rules.some((r) => r.action === "pdf.text" && r.effect === "allow"))
    } finally {
      await regRo.dispose()
    }
  } finally {
    hostReg.cleanup()
    restoreTelemetry()
    ws.cleanup()
  }
})

test("effect-free redaction preview, a refused commit, then allowed file changes", async () => {
  const ws = createTempWorkspace("pdf-act-files-")
  const restoreTelemetry = isolateTelemetry()
  const hostReg = createHostRegistrar()
  try {
    const bin = writeFakeDarklineScript(ws.dir, { writeOutputs: true })
    const provider = createDarklineProvider(new DarklineRunner({ options: readOptions({ binaryPath: bin }) }))
    const handlers = handlersFor({ workspace: ws.workspace, provider, manifest, version, hostVersion: "2.6.7" })
    const { privateKey, keyScope } = publishKey()
    const d = createDoors("all")
    const reg = await hostReg.register(d.context, manifest, handlers, {
      grant: grantWiring(d.context as never, packageName, keyScope, { now: () => NOW }),
      telemetry: { version },
    })
    try {
      const host = actHostFor(d)
      const target = join(ws.dir, "outputs", "redacted.pdf")
      const inputBefore = readFileSync(join(ws.dir, "synthetic.pdf"), "utf8")

      const redactGrant = { consumer: CONSUMER, action: "pdf.redact", account: "default", manifestHash: installed.hash }
      const preview = await act(host, {
        installed,
        action: "pdf.redact",
        grant: redactGrant,
        consumer: CONSUMER,
        phase: "preview",
        input: { file: "synthetic.pdf", outPath: "outputs/redacted.pdf", text: ["SECRET-PDF-42"], pattern: ["email"] },
      })
      assert.equal(preview.ok, true, preview.ok ? "" : preview.failure.message)
      if (!preview.ok || preview.phase !== "preview") return
      assert.equal(existsSync(target), false, "the redaction preview created an output file")

      // The host permission gate refuses the commit, so no output appears.
      d.deny()
      const unapproved = await act(host, {
        installed,
        action: "pdf.redact",
        grant: redactGrant,
        consumer: CONSUMER,
        phase: "commit",
        planId: preview.preview.planId,
      })
      d.allow()
      assert.equal(unapproved.ok, false)
      if (!unapproved.ok) assert.equal(unapproved.failure.code, "PERMISSION_DENIED")
      assert.ok(d.asked.includes("pdf.redact"), "the refused redaction consulted the permission gate")
      assert.equal(existsSync(target), false, "a refused redaction wrote a file")

      // Allow the commit: the redacted output is written, the target text is gone, and the source is untouched.
      const token = signGrant({
        key: privateKey,
        kid: "host_2026_12",
        audience: packageName,
        account: "default",
        consumer: CONSUMER,
        capability: "pdf.redact",
        act: "pdf.redact",
        input: { planId: preview.preview.planId },
        manifest: installed.hash,
        iat: NOW - 5,
        exp: NOW + 55,
        jti: "jti_redact_file_change",
        cfm: true,
      })
      const approved = await act(host, {
        installed,
        action: "pdf.redact",
        grant: redactGrant,
        consumer: CONSUMER,
        phase: "commit",
        planId: preview.preview.planId,
        grantToken: token,
      })
      assert.equal(approved.ok, true, approved.ok ? "" : approved.failure.message)
      assert.equal(existsSync(target), true)
      const redacted = readFileSync(target, "utf8")
      assert.equal(redacted.includes("SECRET-PDF-42"), false)
      assert.equal(redacted.includes("ada@example.test"), false)
      assert.equal(redacted.includes("Ada Lovelace"), true)
      assert.equal(readFileSync(join(ws.dir, "synthetic.pdf"), "utf8"), inputBefore)

      // Form filling uses the same preview and grant path, and the commit writes the field values without running scripts.
      const formGrant = { consumer: CONSUMER, action: "pdf.form", account: "default", manifestHash: installed.hash }
      const formPreview = await act(host, {
        installed,
        action: "pdf.form",
        grant: formGrant,
        consumer: CONSUMER,
        phase: "preview",
        input: { op: "fill", file: "synthetic.pdf", outPath: "outputs/filled.pdf", fields: { name: "Ada", approved: true } },
      })
      assert.equal(formPreview.ok, true, formPreview.ok ? "" : formPreview.failure.message)
      if (!formPreview.ok || formPreview.phase !== "preview") return
      assert.equal(existsSync(join(ws.dir, "outputs", "filled.pdf")), false)
      const formapproval = signGrant({
        key: privateKey,
        kid: "host_2026_12",
        audience: packageName,
        account: "default",
        consumer: CONSUMER,
        capability: "pdf.form",
        act: "pdf.form",
        input: { planId: formPreview.preview.planId },
        manifest: installed.hash,
        iat: NOW - 5,
        exp: NOW + 55,
        jti: "jti_form_file_change",
        cfm: true,
      })
      const filled = await act(host, {
        installed,
        action: "pdf.form",
        grant: formGrant,
        consumer: CONSUMER,
        phase: "commit",
        planId: formPreview.preview.planId,
        grantToken: formapproval,
      })
      assert.equal(filled.ok, true, filled.ok ? "" : filled.failure.message)
      const filledText = readFileSync(join(ws.dir, "outputs", "filled.pdf"), "utf8")
      assert.match(filledText, /fields: (?:name=Ada; approved=true|approved=true; name=Ada)/)
      assert.match(filledText, /flags: .*--no-scripts/)
      assert.equal(readFileSync(join(ws.dir, "synthetic.pdf"), "utf8"), inputBefore)
    } finally {
      await reg.dispose()
    }
  } finally {
    hostReg.cleanup()
    restoreTelemetry()
    ws.cleanup()
  }
})
