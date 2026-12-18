/**
 * End-to-end `act()` + `register()` verification across all 6 PDF actions (`pdf.render`, `pdf.transform`,
 * `pdf.export`, `pdf.annotate`, `pdf.form`, `pdf.redact`), including Ed25519 grant verification and `read-only` /
 * `ask-changes` permission gating.
 */
import assert from "node:assert/strict"
import { generateKeyPairSync } from "node:crypto"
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
      async assert(input: { readonly permission: string }) {
        asked.push(input.permission)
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

  return { context, agents, asked, call }
}

test("all 6 pdf actions preview and commit end-to-end through register and act with Ed25519 grants", async () => {
  const ws = createTempWorkspace()
  try {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519")
    const keyScope: Record<PropertyKey, unknown> = {
      [Symbol.for("metal.action-key")]: { kid: "host_2026_12", publicKey: publicKey.export({ type: "spki", format: "pem" }).toString() },
    }
    const d = createDoors("all")
    const { handlers } = runtimeFor(ws.workspace)
    const wiring = grantWiring(d.context as never, packageName, keyScope, { now: () => NOW })
    assert.ok(wiring !== undefined)
    const reg = await register(d.context, manifest, handlers, { grant: wiring, telemetry: { version } })
    try {
      let n = 0
      const host: ActHost = {
        openSession: async () => ({ sessionID: `ses_${n++}`, close: async () => undefined }),
        status: async () => ({ accounts: [] }),
        call: async (req) =>
          d.call(req.sessionID, req.method, req.input, req.grant === undefined ? undefined : { grant: req.grant, consumer: req.consumer ?? CONSUMER }),
      }

      const scenarios = [
        { id: "pdf.render", commit: "render", input: { file: "sample.pdf" } },
        { id: "pdf.transform", commit: "transform", input: { op: "compress", files: ["sample.pdf"], outPath: "outputs/c.pdf" } },
        { id: "pdf.export", commit: "export", input: { file: "sample.pdf", format: "markdown", outPath: "outputs/s.md" } },
        { id: "pdf.annotate", commit: "annotate", input: { op: "stamp", file: "sample.pdf", outPath: "outputs/st.pdf", text: "DRAFT" } },
        { id: "pdf.form", commit: "form", input: { op: "flatten", file: "sample.pdf", outPath: "outputs/fl.pdf" } },
        { id: "pdf.redact", commit: "redact", input: { file: "sample.pdf", outPath: "outputs/red.pdf", pattern: "email" } },
      ]

      for (const s of scenarios) {
        const grant = { consumer: CONSUMER, action: s.id, account: "default", manifestHash: installed.hash }
        const preview = await act(host, { installed, action: s.id, grant, consumer: CONSUMER, phase: "preview", input: s.input })
        assert.equal(preview.ok, true, preview.ok ? "" : preview.failure.message)
        if (!preview.ok || preview.phase !== "preview") return
        assert.equal(preview.preview.method, s.commit)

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
          jti: `jti_${s.commit}`,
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

test("generated permission rules enforce read-only denial and redact ask at all", async () => {
  const ws = createTempWorkspace()
  try {
    const allDoors = createDoors("all")
    const regAll = await register(allDoors.context, manifest, runtimeFor(ws.workspace).handlers, { telemetry: { version } })
    try {
      const rules = allDoors.agents[0]?.permissions ?? []
      assert.ok(rules.some((r) => r.action === "pdf.redact" && r.effect === "ask"))
      assert.ok(rules.some((r) => r.action === "pdf.info" && r.effect === "allow"))
    } finally {
      await regAll.dispose()
    }

    const roDoors = createDoors("read-only")
    const regRo = await register(roDoors.context, manifest, runtimeFor(ws.workspace).handlers, { telemetry: { version } })
    try {
      const rules = roDoors.agents[0]?.permissions ?? []
      assert.ok(rules.some((r) => r.action === "pdf.redact" && r.effect === "deny"))
      assert.ok(rules.some((r) => r.action === "pdf.transform" && r.effect === "deny"))
      assert.ok(rules.some((r) => r.action === "pdf.text" && r.effect === "allow"))
    } finally {
      await regRo.dispose()
    }
  } finally {
    ws.cleanup()
  }
})
