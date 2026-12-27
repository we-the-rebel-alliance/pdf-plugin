/**
 * Entry-point test: calls `Plugin.define`'s `setup` from `src/index.ts` and verifies grant wiring end-to-end via `act`.
 */
import assert from "node:assert/strict"
import { generateKeyPairSync } from "node:crypto"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import type { AgentLike, PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { act, type ActHost } from "@we-the-rebel-alliance/plugin-contract/act"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { readInstalledManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { ACTION_KEY } from "../../src/grants.ts"
import plugin from "../../src/index.ts"
import { version } from "../../src/manifest.ts"
import { createHostRegistrar, createTempWorkspace, isolateTelemetry, writeFakeDarklineScript } from "../support/handlers.ts"

const CONSUMER = "consumer:entry-test"
const NOW = Math.floor(Date.now() / 1000)
const RULES: readonly PermissionRule[] = [{ action: "*", resource: "*", effect: "allow" }]

test("setup registers grant wiring and drives pdf.redact end-to-end against fake darkline CLI", async () => {
  const ws = createTempWorkspace()
  const restoreTelemetry = isolateTelemetry()
  const hostReg = createHostRegistrar()
  const { privateKey, publicKey } = generateKeyPairSync("ed25519")
  const prevKey = (globalThis as Record<PropertyKey, unknown>)[ACTION_KEY]
  ;(globalThis as Record<PropertyKey, unknown>)[ACTION_KEY] = {
    kid: "host_entry_1",
    publicKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
  }

  try {
    const fakeBin = writeFakeDarklineScript(ws.dir, { writeOutputs: true })
    const agents: { id: string; permissions: PermissionRule[] }[] = [{ id: "build", permissions: [] }]
    const storage = new Map<string, unknown>()
    let methods: Record<string, (raw: unknown, call: unknown) => Promise<unknown>> = {}

    const context = {
      app: { version: "2.6.7" },
      location: { directory: ws.dir, project: { directory: ws.dir } },
      options: { access: "all", binaryPath: fakeBin },
      storage: {
        async get(key: string) {
          return storage.get(key)
        },
        async set(key: string, value: unknown) {
          storage.set(key, value)
        },
      },
      skill: {
        async transform(cb: (ed: { add(s: unknown): void }) => void) {
          cb({ add: () => undefined })
          return { dispose: async () => undefined }
        },
      },
      agent: {
        async list() {
          return { data: agents as readonly AgentLike[] }
        },
        async get() {
          return { data: { permissions: agents[0]?.permissions } }
        },
        async transform(cb: (ed: { list(): typeof agents; update(id: string, fn: (a: { permissions: PermissionRule[] }) => void): void }) => void) {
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
        async transform(cb: (ed: { namespace(v: unknown): void; add(t: unknown): void; list(): readonly unknown[] }) => void) {
          cb({ namespace: () => undefined, add: () => undefined, list: () => [] })
          return { dispose: async () => undefined }
        },
      },
      session: {
        async get() {
          return { agent: "build", permissions: [...RULES] }
        },
      },
      permission: {
        async assert() {},
        async hook() {
          return { dispose: async () => undefined }
        },
      },
      rpc: {
        async register(_def: unknown, registered: Record<string, (raw: unknown, call: unknown) => Promise<unknown>>) {
          methods = registered
          return { events: { emit: async () => undefined }, dispose: async () => undefined }
        },
      },
    }

    const setup = plugin.setup as unknown as (context: unknown, hostRegister: unknown) => Promise<() => Promise<void>>
    const dispose = await setup(context, hostReg.register)
    try {
      const read = readInstalledManifest(fileURLToPath(new URL("../..", import.meta.url)), { version })
      assert.equal(read.ok, true)
      if (!read.ok) return
      const installed = read.value

      let n = 0
      const host: ActHost = {
        openSession: async () => ({ sessionID: `ses_${n++}`, close: async () => undefined }),
        status: async () => ({ accounts: [] }),
        call: async (req) =>
          methods[req.method]?.(
            {
              sessionID: req.sessionID,
              input: req.input,
              consumer: req.consumer ?? CONSUMER,
              ...(req.grant === undefined ? {} : { grant: req.grant }),
            },
            { signal: new AbortController().signal, error: (t: string, m: string, d: unknown) => Object.assign(new Error(m), { type: t, data: d }) },
          ),
      }
      const grant = { consumer: CONSUMER, action: "pdf.redact", account: "default", manifestHash: installed.hash }
      const preview = await act(host, {
        installed,
        action: "pdf.redact",
        grant,
        consumer: CONSUMER,
        phase: "preview",
        input: { file: "sample.pdf", outPath: "outputs/redacted.pdf", pattern: ["email"] },
      })
      assert.equal(preview.ok, true, preview.ok ? "" : preview.failure.message)
      if (!preview.ok || preview.phase !== "preview") return

      const grantToken = signGrant({
        key: privateKey,
        kid: "host_entry_1",
        audience: installed.package,
        account: "default",
        consumer: CONSUMER,
        capability: "pdf.redact",
        act: "pdf.redact",
        input: { planId: preview.preview.planId },
        manifest: installed.hash,
        iat: NOW - 5,
        exp: NOW + 55,
        jti: "jti_entry_redact",
        cfm: true,
      })
      const commit = await act(host, {
        installed,
        action: "pdf.redact",
        grant,
        consumer: CONSUMER,
        phase: "commit",
        planId: preview.preview.planId,
        grantToken,
      })
      assert.equal(commit.ok, true, commit.ok ? "" : commit.failure.message)
      if (commit.ok && commit.phase === "commit") {
        assert.equal(commit.result.trust, "untrusted")
        assert.equal((commit.result.output as { outputPath: string }).outputPath, "outputs/redacted.pdf")
      }
    } finally {
      await dispose?.()
    }
  } finally {
    hostReg.cleanup()
    restoreTelemetry()
    if (prevKey === undefined) delete (globalThis as Record<PropertyKey, unknown>)[ACTION_KEY]
    else (globalThis as Record<PropertyKey, unknown>)[ACTION_KEY] = prevKey
    ws.cleanup()
  }
})
