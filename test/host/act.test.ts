/**
 * End-to-end `act()` + `register()` verification across all 6 PDF actions (`pdf.render`, `pdf.transform`,
 * `pdf.export`, `pdf.annotate`, `pdf.form`, `pdf.redact`), including Ed25519 grant verification and `read-only` /
 * `ask-changes` permission gating.
 *
 * The `ask-changes` cases run the real gates: the generated rules make every non-read method `ask`, `redact` asks even
 * under `all` because its manifest effect is `ask`, and a commit whose host-signed grant is missing, mis-signed or
 * replayed is refused. A negative case that passes for the wrong reason still fails here, because each asserts the
 * refusal code the contract names.
 */
import assert from "node:assert/strict"
import { generateKeyPairSync } from "node:crypto"
import { existsSync } from "node:fs"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import type { AgentLike, PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { act, type ActHost } from "@we-the-rebel-alliance/plugin-contract/act"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { readInstalledManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { register, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { grantWiring } from "../../src/grants.ts"
import { manifest, packageName, version } from "../../src/manifest.ts"
import { createTempWorkspace, runtimeFor } from "../support/handlers.ts"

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
      async transform(cb: (editor: { namespace(v: unknown): void; add(t: unknown): void }) => void) {
        cb({ namespace: () => undefined, add: () => undefined })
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

  const call = (sessionID: string, method: string, input: unknown, grant?: { readonly grant: string; readonly consumer: string }) => {
    const fn = rpcMethods[method]
    if (fn === undefined) throw new Error(`missing RPC method ${method}`)
    return fn(
      { sessionID, input, ...(grant ?? {}) },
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
    call: async (req) =>
      doors.call(req.sessionID, req.method, req.input, req.grant === undefined ? undefined : { grant: req.grant, consumer: req.consumer ?? CONSUMER }),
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
  try {
    const { privateKey, keyScope } = publishKey()
    const d = createDoors("all")
    const { handlers } = runtimeFor(ws.workspace)
    const wiring = grantWiring(d.context as never, packageName, keyScope, { now: () => NOW })
    assert.ok(wiring !== undefined)
    const reg = await register(d.context, manifest, handlers, { grant: wiring, telemetry: { version } })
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
    ws.cleanup()
  }
})

test("a commit without a grant token, or with a mis-signed one, is refused", async () => {
  const ws = createTempWorkspace()
  try {
    const { privateKey, keyScope } = publishKey()
    const d = createDoors("all")
    const reg = await register(d.context, manifest, runtimeFor(ws.workspace).handlers, {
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

      // No token at all: `act` refuses the commit before any call is made.
      const without = await act(host, {
        installed,
        action: "pdf.export",
        grant,
        consumer: CONSUMER,
        phase: "commit",
        planId: preview.preview.planId,
      })
      assert.equal(without.ok, false)
      if (!without.ok) assert.equal(without.failure.code, "PERMISSION_DENIED")

      // A token signed for another capability: the commit must not run.
      const wrong = signGrant({
        key: privateKey,
        kid: "host_2026_12",
        audience: packageName,
        account: "default",
        consumer: CONSUMER,
        capability: "pdf.redact",
        act: "pdf.export",
        input: { planId: preview.preview.planId },
        manifest: installed.hash,
        iat: NOW - 5,
        exp: NOW + 55,
        jti: "jti_wrong_capability",
        cfm: true,
      })
      // A token for another capability reaches the plugin and is refused there: an invalid grant, no write.
      const misSigned = (await d.call("ses_missigned", "export", { planId: preview.preview.planId }, { grant: wrong, consumer: CONSUMER })) as {
        type?: string
        data?: { code?: string }
      }
      assert.equal(misSigned.type, "failed")
      assert.equal(misSigned.data?.code, "GRANT_INVALID")

      // The same token twice: the second use is refused as replayed.
      const token = signGrant({
        key: privateKey,
        kid: "host_2026_12",
        audience: packageName,
        account: "default",
        consumer: CONSUMER,
        capability: "pdf.export",
        act: "pdf.export",
        input: { planId: preview.preview.planId },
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
        planId: preview.preview.planId,
        grantToken: token,
      })
      assert.equal(first.ok, true)
      // A fresh plan, and the token already spent once: the second use cannot run.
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
      const replay = signGrant({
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
      // The same `jti` again is a replay, and the plugin answers the contract's grant failure.
      const second = (await d.call("ses_replay", "export", { planId: again.preview.planId }, { grant: replay, consumer: CONSUMER })) as {
        type?: string
        data?: { code?: string }
      }
      assert.equal(second.type, "failed")
      assert.equal(second.data?.code, "GRANT_INVALID")
      // Nothing was written for the replayed commit.
      assert.equal(existsSync(`${ws.dir}/outputs/s2.md`), false)
    } finally {
      await reg.dispose()
    }
  } finally {
    ws.cleanup()
  }
})

test("under ask-changes every write asks, and a denied ask refuses the call", async () => {
  const ws = createTempWorkspace()
  try {
    const d = createDoors("ask-changes")
    const reg = await register(d.context, manifest, runtimeFor(ws.workspace).handlers, { telemetry: { version } })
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
    ws.cleanup()
  }
})

test("generated permission rules enforce read-only denial, and redact asks at all", async () => {
  const ws = createTempWorkspace()
  try {
    const allDoors = createDoors("all")
    const regAll = await register(allDoors.context, manifest, runtimeFor(ws.workspace).handlers, { telemetry: { version } })
    try {
      const rules = allDoors.agents[0]?.permissions ?? []
      // `redact` declares `effect: "ask"`, so it asks even at `all`.
      assert.ok(rules.some((r) => r.action === "pdf.redact" && r.effect === "ask"))
      // The other five writes follow the access level, which here is `all`.
      for (const method of ["render", "transform", "export", "annotate", "form"]) {
        assert.ok(rules.some((r) => r.action === `pdf.${method}` && r.effect === "allow"), `${method} must run under all`)
      }
      assert.ok(rules.some((r) => r.action === "pdf.info" && r.effect === "allow"))
    } finally {
      await regAll.dispose()
    }

    const roDoors = createDoors("read-only")
    const regRo = await register(roDoors.context, manifest, runtimeFor(ws.workspace).handlers, { telemetry: { version } })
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
    ws.cleanup()
  }
})
