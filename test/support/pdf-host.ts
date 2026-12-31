/**
 * Registered plugin host helper for real-binary restart and replay tests.
 *
 * It mirrors the RPC door wiring used by the host tests, with a caller-chosen durable execution journal path so a
 * registration can be disposed, reopened, and replayed across a simulated restart.
 */
import { createHostExecution, openExecutionJournal } from "@we-the-rebel-alliance/plugin-contract/execution"
import { createHostRegistration, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import type { AgentLike, PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { handlersFor } from "../../src/handlers/index.ts"
import { manifest, version } from "../../src/manifest.ts"
import { readOptions } from "../../src/options.ts"
import { createDarklineProvider } from "../../src/provider/darkline.ts"
import { DarklineRunner } from "../../src/provider/runner.ts"

export interface RegisteredPdfHost {
  readonly call: (method: string, input: unknown, signal?: AbortSignal) => Promise<unknown>
  readonly asked: readonly string[]
  readonly dispose: () => Promise<void>
}

function makeContext(options: Readonly<Record<string, unknown>>, asked: string[]) {
  const agents: { id: string; permissions: PermissionRule[] }[] = [{ id: "build", permissions: [] }]
  const storage = new Map<string, unknown>()
  let rpcMethods: Record<string, (raw: unknown, call: unknown) => Promise<unknown>> = {}
  const context = {
    options,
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
        return { data: { permissions: agents.find((agent) => agent.id === agentID)?.permissions ?? [] } }
      },
      async transform(
        cb: (editor: {
          list(): typeof agents
          update(id: string, fn: (agent: { permissions: PermissionRule[] }) => void): void
        }) => void,
      ) {
        cb({
          list: () => agents,
          update(id, fn) {
            const found = agents.find((agent) => agent.id === id)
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
      async assert(input: { readonly action: string }) {
        asked.push(input.action)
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
  const call = (method: string, input: unknown, signal?: AbortSignal): Promise<unknown> => {
    const fn = rpcMethods[method]
    if (fn === undefined) throw new Error(`missing RPC method ${method}`)
    return fn(
      { sessionID: "ses_real", input },
      {
        signal: signal ?? new AbortController().signal,
        error: (type: string, message: string, data: unknown) => Object.assign(new Error(message), { type, data }),
      },
    )
  }
  return { context, call }
}

export async function openPdfRegistration(workspaceDir: string, binaryPath: string, journalPath: string): Promise<RegisteredPdfHost> {
  const journal = openExecutionJournal({ path: journalPath })
  journal.recover()
  const execution = createHostExecution({
    journal,
    authorize(request: {
      readonly method: string
      readonly planId?: string | undefined
      readonly package: string
      readonly account: string
      readonly action?: string | undefined
    }) {
      return {
        operationId: `op:real:${request.method}:${request.planId ?? "call"}`,
        package: request.package,
        principal: { actor: { kind: "person", id: "person:real" } },
        credential: `credential:${request.account}`,
        policyVersion: "policy:real:1",
        authority: { access: "all", grantRev: 1 },
        authorityExpiresAt: 4_102_444_800_000,
        targets: { account: request.account, resource: request.action ?? "plugin" },
      }
    },
  })
  const registrar = createHostRegistration({
    execution,
    authenticateInvocation(request: {
      readonly claimedSessionID?: string | undefined
      readonly claimedConsumer?: string | undefined
      readonly messageID?: string | undefined
    }) {
      return {
        sessionID: request.claimedSessionID ?? "ses_real",
        agent: "build",
        consumer: request.claimedConsumer ?? "build",
        messageID: request.messageID ?? "msg_real",
      }
    },
  })
  const asked: string[] = []
  const { context, call } = makeContext({ access: "all", binaryPath }, asked)
  const provider = createDarklineProvider(new DarklineRunner({ options: readOptions({ access: "all", binaryPath }) }))
  const handlers = handlersFor({
    workspace: { directory: workspaceDir },
    provider,
    manifest,
    version,
    hostVersion: "2.6.7",
  })
  const registration = await registrar.register(context, manifest, handlers, {
    telemetry: { version },
  })
  return {
    call,
    asked,
    async dispose() {
      await registration.dispose()
      journal.close()
    },
  }
}
