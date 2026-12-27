import assert from "node:assert/strict"
import { test } from "node:test"
import type { AgentLike, PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import type { RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest, version } from "../../src/manifest.ts"
import { createHostRegistrar, createTempWorkspace, isolateTelemetry, runtimeFor } from "../support/handlers.ts"

test("register emits plugin telemetry with version for pdf methods without accounts", async () => {
  const ws = createTempWorkspace()
  const restoreTelemetry = isolateTelemetry()
  const hostReg = createHostRegistrar()
  try {
    const { handlers } = runtimeFor(ws.workspace)
    const agents: AgentLike[] = [{ id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" } as PermissionRule] }]
    let rpcHandlers: Record<string, (raw: unknown, ctx: unknown) => Promise<unknown>> = {}
    const ctx: RegisterContext = {
      options: { access: "all" },
      agent: {
        list: async () => ({ data: agents }),
        get: async () => ({ data: { permissions: agents[0]?.permissions ?? [] } }),
        transform: async (cb) => {
          cb({ list: () => agents, update: (_id, fn) => fn(agents[0] as never) })
          return { dispose: async () => undefined }
        },
      },
      session: { get: async () => ({ agent: "build", permissions: agents[0]?.permissions ?? [] }) },
      permission: { assert: async () => undefined, hook: async () => ({ dispose: async () => undefined }) },
      tool: {
        transform: async (cb) => {
          cb({ namespace: () => undefined, add: () => undefined, list: () => [] })
          return { dispose: async () => undefined }
        },
      },
      rpc: {
        register: async (_def, table) => {
          rpcHandlers = table as unknown as typeof rpcHandlers
          return { events: { emit: async () => undefined }, dispose: async () => undefined }
        },
      },
    }
    const registration = await hostReg.register(ctx, manifest, handlers, { telemetry: { version } })
    try {
      const st = (await rpcHandlers.status?.(
        { sessionID: "ses_t", input: {} },
        { signal: new AbortController().signal, error: (_t: string, m: string) => new Error(m) },
      )) as { name: string; version: string; state: string }
      assert.equal(st.name, "pdf")
      assert.equal(st.version, version)
      assert.equal(st.state, "ready")
    } finally {
      await registration.dispose()
    }
  } finally {
    hostReg.cleanup()
    restoreTelemetry()
    ws.cleanup()
  }
})
