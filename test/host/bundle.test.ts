/**
 * The shipped bundle, exercised directly.
 *
 * Every other test imports `src/`; this one loads `dist/index.js`, the file a tag installs, so a value that only
 * resolves from source is caught here. The pinned OCR manifest used to be read from `../../manifest/darkline.json`,
 * which works from `src/` and points outside the package from `dist/`, leaving `status` blind to the models.
 */
import assert from "node:assert/strict"
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import type { AgentLike, PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { createHostRegistrar, isolateTelemetry } from "../support/handlers.ts"

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const bundlePath = join(root, "dist", "index.js")

/** A workspace with a fake `darkline`, and the option the plugin needs to find it. */
function fakeBinary(dir: string): string {
  const bin = join(dir, "darkline")
  writeFileSync(bin, "#!/bin/sh\necho darkline 1.0.0-bundle\n")
  chmodSync(bin, 0o755)
  return bin
}

/** Register the shipped bundle and read `status` through its own RPC door. */
async function statusOf(options: Readonly<Record<string, unknown>>, directory: string): Promise<Record<string, unknown>> {
  const { default: plugin } = (await import(bundlePath)) as { default: { setup(context: unknown): Promise<() => Promise<void>> } }
  const agents: { id: string; permissions: PermissionRule[] }[] = [{ id: "build", permissions: [] }]
  let methods: Record<string, (raw: unknown, call: unknown) => Promise<unknown>> = {}
  const context = {
    app: { version: "2.6.7" },
    location: { directory, project: { directory } },
    options,
    storage: { async get() { return undefined }, async set() { return undefined } },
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
      async get() {
        return { data: { permissions: agents[0]?.permissions ?? [] } }
      },
      async transform(callback: (editor: { list(): typeof agents; update(id: string, fn: (agent: { permissions: PermissionRule[] }) => void): void }) => void) {
        callback({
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
      async transform(callback: (editor: { namespace(value: unknown): void; add(tool: unknown): void; list(): readonly unknown[] }) => void) {
        callback({ namespace: () => undefined, add: () => undefined, list: () => [] })
        return { dispose: async () => undefined }
      },
    },
    session: {
      async get() {
        return { agent: "build", permissions: [{ action: "*", resource: "*", effect: "allow" as const }] }
      },
    },
    permission: {
      async assert() {},
      async hook() {
        return { dispose: async () => undefined }
      },
    },
    rpc: {
      async register(_definition: unknown, registered: Record<string, (raw: unknown, call: unknown) => Promise<unknown>>) {
        methods = registered
        return { events: { emit: async () => undefined }, dispose: async () => undefined }
      },
    },
  }
  const restoreTelemetry = isolateTelemetry()
  const hostReg = createHostRegistrar()
  const setup = plugin.setup as unknown as (context: unknown, hostRegister: unknown) => Promise<() => Promise<void>>
  const dispose = await setup(context, hostReg.register)
  try {
    const answer = await methods.status?.(
      { sessionID: "ses_bundle", input: {} },
      { signal: new AbortController().signal, error: (type: string, message: string, data: unknown) => Object.assign(new Error(message), { type, data }) },
    )
    return answer as Record<string, unknown>
  } finally {
    await dispose()
    hostReg.cleanup()
    restoreTelemetry()
  }
}

/** The models the pin names, read from the manifest, so the test is not a copy of the list. */
function pinnedModelIds(): readonly string[] {
  const manifest = JSON.parse(readFileSync(join(root, "manifest", "darkline.json"), "utf8")) as {
    readonly ocrModels?: { readonly files?: ReadonlyArray<{ readonly model?: unknown }> }
  }
  return [...new Set((manifest.ocrModels?.files ?? []).map((file) => file.model).filter((id): id is string => typeof id === "string" && id !== ""))]
}

/** A model directory holding `ids`, each with the `inference.onnx` a real install has. */
function modelsAt(root: string, ids: readonly string[]): string {
  const dir = join(root, "ocr-models")
  for (const id of ids) {
    mkdirSync(join(dir, id), { recursive: true })
    writeFileSync(join(dir, id, "inference.onnx"), "onnx")
    writeFileSync(join(dir, id, "inference.yml"), "yml")
  }
  return dir
}

test("the shipped bundle reports the pinned OCR models, so status does not go blind once installed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pdf-bundle-status-"))
  try {
    const pin = pinnedModelIds()
    assert.ok(pin.length > 0, "the manifest names no model")

    // Two of six: the detection and recognition pair alone. OCR runs, so nothing is wrong.
    const pair = modelsAt(join(dir, "pair"), ["PP-OCRv6_small_det", "PP-OCRv6_small_rec"])
    const partial = await statusOf({ binaryPath: fakeBinary(dir), ocrModelsDir: pair }, dir)
    assert.equal(partial.state, "ready")
    assert.equal(partial.nextStep, null)

    // Every pinned model: still ready, and the same answer, because optional models never change the verdict.
    const full = modelsAt(join(dir, "full"), pin)
    const complete = await statusOf({ binaryPath: fakeBinary(dir), ocrModelsDir: full }, dir)
    assert.equal(complete.state, "ready")
    assert.equal(complete.nextStep, null)

    // Detection without recognition cannot OCR, and the refusal names the model and the directory.
    const detectionOnly = modelsAt(join(dir, "det"), ["PP-OCRv6_small_det"])
    const broken = await statusOf({ binaryPath: fakeBinary(dir), ocrModelsDir: detectionOnly }, dir)
    assert.equal(broken.state, "error")
    assert.match(String(broken.nextStep), /PP-OCRv6_small_rec/)
    const advice = `PP-OCR FP16 models: add PP-OCRv6_small_rec to ${detectionOnly}.`
    if (advice.length <= 160) assert.equal(broken.nextStep, advice)
    else assert.match(String(broken.nextStep), /options\.ocrModelsDir/)

    // Keep both required ids, even when the full path would push them past the status limit.
    const optionalOnly = modelsAt(join(dir, "long-path/".repeat(20)), ["PP-OCRv6_tiny_det"])
    const long = await statusOf({ binaryPath: fakeBinary(dir), ocrModelsDir: optionalOnly }, dir)
    assert.equal(long.state, "error")
    assert.equal(long.nextStep, "PP-OCR FP16 models: add PP-OCRv6_small_det and PP-OCRv6_small_rec. Check options.ocrModelsDir.")

    const recognitionOnly = modelsAt(join(dir, "rec"), ["PP-OCRv6_small_rec"])
    const missingDetector = await statusOf({ binaryPath: fakeBinary(dir), ocrModelsDir: recognitionOnly }, dir)
    assert.equal(missingDetector.state, "error")
    assert.match(String(missingDetector.nextStep), /add PP-OCRv6_small_det/)
    assert.doesNotMatch(String(missingDetector.nextStep), /PP-OCRv6_small_rec|tiny|arabic/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the bundle carries the pin itself, so it needs no file beside the installed package", () => {
  const source = readFileSync(bundlePath, "utf8")
  // esbuild inlined the manifest: the model names are in the bundle, and no run-time path lookup replaced them.
  assert.match(source, /PP-OCRv6_small_det/)
  assert.equal(/new URL\("\.\.\/\.\.\/manifest\/darkline\.json"/.test(source), false, "the bundle still resolves the manifest at run time")
})
