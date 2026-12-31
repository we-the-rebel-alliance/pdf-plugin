/**
 * Deterministic test helpers: a fake `PdfProvider`, a fake `darkline` executable that validates its own command line
 * against the pinned upstream clap definitions, and `MethodCall` wiring.
 *
 * The fake binary is deliberately strict. It models the plugin's subset of commands and flags from
 * `anomalyco/darkline@f6120199e37b985e54ac7d2f604cccb632c9f616` (`apps/cli/src/cmd/`), the positional arity
 * of each, and the positional order, so a wrong flag, a wrong flag spelling, or a query passed before the file makes it
 * exit with clap's own `invalid_argument` status 2 rather than answering. A test that only checks the arguments the
 * plugin produced could pass while the real CLI rejected them; this one cannot.
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Bus, BusEmitResult } from "@we-the-rebel-alliance/plugin-contract/bus"
import { createHostExecution, openExecutionJournal } from "@we-the-rebel-alliance/plugin-contract/execution"
import { createHostRegistration, type HostRegistration, type MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Workspace } from "../../src/confine.ts"
import { handlersFor, type HandlerDeps } from "../../src/handlers/index.ts"
import { manifest, version } from "../../src/manifest.ts"
import type { BinaryStatus, OcrStatus, PdfProvider } from "../../src/provider/types.ts"

export interface RecordedCall {
  readonly op: string
  readonly req: unknown
}

/** An OCR status with every pinned model present, for tests that are not about OCR. */
export const READY_OCR: OcrStatus = {
  modelsDir: "/home/test/.cache/reader-ocr/models",
  variant: "fp16",
  models: [
    { id: "PP-OCRv6_small_det", present: true, group: "detection" },
    { id: "PP-OCRv6_small_rec", present: true, group: "recognition" },
    { id: "arabic_PP-OCRv5_mobile_rec", present: true, group: "optional" },
    { id: "PP-LCNet_x1_0_doc_ori", present: true, group: "optional" },
  ],
  ready: true,
  complete: true,
}

/** Build a valid single-page PDF 1.4 containing literal text lines for real-binary tests. */
export function makeMinimalPdf(lines: readonly string[], extraContent = ""): Buffer {
  const stream = ["BT", "/F1 12 Tf", "72 720 Td", ...lines.flatMap((line, i) => (i === 0 ? [`(${line}) Tj`] : ["0 -20 Td", `(${line}) Tj`])), "ET", extraContent].join("\n")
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
  for (const obj of objects) {
    offsets.push(offset)
    const buf = Buffer.from(obj)
    chunks.push(buf)
    offset += buf.length
  }
  const xref = [`xref\n0 ${offsets.length}\n0000000000 65535 f \n`, ...offsets.slice(1).map((pos) => `${String(pos).padStart(10, "0")} 00000 n \n`)].join("")
  chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`))
  return Buffer.concat(chunks)
}

export function createTempWorkspace(prefix = "pdf-plugin-ws-"): {
  readonly dir: string
  readonly workspace: Workspace
  readonly cleanup: () => void
} {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  writeFileSync(join(dir, "sample.pdf"), "%PDF-1.7\n1 0 obj<<>>endobj\n")
  writeFileSync(join(dir, "other.pdf"), "%PDF-1.7\n2 0 obj<<>>endobj\n")
  writeFileSync(join(dir, "synthetic.pdf"), "%PDF-1.7\nAda Lovelace ada@example.test 4111-1111-1111-1111 SECRET-PDF-42\n")
  writeFileSync(join(dir, "scanned.pdf"), "%PDF-1.7\nscanned image only\n")
  writeFileSync(join(dir, "figures.pdf"), "%PDF-1.7\nsynthetic figure source\n")
  mkdirSync(join(dir, "assets"), { recursive: true })
  mkdirSync(join(dir, "fixtures"), { recursive: true })
  writeFileSync(join(dir, "fixtures", "sample.pdf"), "%PDF-1.7\n1 0 obj<<>>endobj\n")
  writeFileSync(join(dir, "assets", "scan.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  return {
    dir,
    workspace: { directory: dir },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

export function createFakePdfProvider(overrides: { readonly status?: BinaryStatus } = {}): {
  readonly provider: PdfProvider
  readonly calls: RecordedCall[]
} {
  const calls: RecordedCall[] = []
  const provider: PdfProvider = {
    async status() {
      calls.push({ op: "status", req: {} })
      return (
        overrides.status ?? {
          available: true,
          binaryPath: "/usr/local/bin/darkline",
          version: "darkline 1.0.0",
          ocr: READY_OCR,
        }
      )
    },
    async info(_ws, req) {
      calls.push({ op: "info", req })
      return {
        file: req.file,
        info: { schema: "reader.info/1", page_count: 3, title: "Quarterly Report", encrypted: false },
      }
    },
    async text(_ws, req) {
      calls.push({ op: "text", req })
      return {
        schema: "reader.text/1",
        file: req.file,
        ocr: req.ocr ?? "off",
        pages: [{ page: 1, text: "Revenue rose 12% year on year." }],
      }
    },
    async search(_ws, req) {
      calls.push({ op: "search", req })
      return {
        schema: `reader.${req.mode}/1`,
        matches: [{ file: req.files[0], page: 1, match: req.query ?? req.pattern ?? "hit" }],
      }
    },
    async diff(_ws, req) {
      calls.push({ op: "diff", req })
      return {
        schema: req.textOnly === true ? "reader.textdiff/1" : "reader.diff/1",
        left: req.left,
        right: req.right,
        changes: 1,
      }
    },
    async render(_ws, req) {
      calls.push({ op: "render", req })
      return { schema: "reader.render/1", outputs: [{ file: req.file, page: 1, path: req.output }] }
    },
    async transform(_ws, req) {
      calls.push({ op: "transform", req })
      return { schema: "reader.write/1", op: req.op, outPath: req.outPath ?? req.files[0] }
    },
    async exportPdf(_ws, req) {
      calls.push({ op: "export", req })
      return { schema: "reader.export/1", to: req.to, outPath: req.outPath }
    },
    async annotate(_ws, req) {
      calls.push({ op: "annotate", req })
      return { schema: "reader.write/1", op: req.op, outPath: req.outPath }
    },
    async form(_ws, req) {
      calls.push({ op: "form", req })
      return { schema: "reader.write/1", op: req.op, outPath: req.outPath }
    },
    async redact(_ws, req) {
      calls.push({ op: "redact", req })
      return { schema: "reader.write/1", outPath: req.outPath, redactedCount: 2 }
    },
  }
  return { provider, calls }
}

/**
 * The fake binary's source.
 *
 * `COMMANDS` is embedded verbatim from the pinned definitions, and the script refuses anything else: an unknown
 * command path, an unknown flag, the wrong number of positionals, or a `search`/`find` call whose first positional is
 * not an existing readable file all answer clap's `invalid_argument` with exit status 2.
 */
const FAKE_SOURCE = readFileSync(new URL("./fake-darkline.mjs", import.meta.url), "utf8")

/** Write the strict fake `darkline` executable, optionally simulating output files in the disposable workspace. */
export function writeFakeDarklineScript(dir: string, options: { readonly writeOutputs?: boolean } = {}): string {
  const script = join(dir, "darkline")
  writeFileSync(script, FAKE_SOURCE.replace("__WRITE_OUTPUTS__", options.writeOutputs === true ? "true" : "false"))
  chmodSync(script, 0o755)
  return script
}

/** A trusted-loader registrar with a disposable host execution capability, for tests only. */
export function createHostRegistrar(options: { readonly journalPath?: string; readonly recover?: boolean } = {}): {
  readonly register: HostRegistration["register"]
  readonly cleanup: () => void
} {
  const dir = options.journalPath === undefined ? mkdtempSync(join(tmpdir(), "pdf-plugin-host-")) : undefined
  const journal = openExecutionJournal({ path: options.journalPath ?? join(dir ?? "", "execution.sqlite") })
  if (options.recover === true) journal.recover()
  const execution = createHostExecution({
    journal,
    authorize(request) {
      return {
        operationId: `op:test-host:${request.method}:${request.planId ?? "call"}`,
        package: request.package,
        principal: { actor: { kind: "person", id: "person:test" } },
        credential: `credential:${request.account}`,
        policyVersion: "policy:test:1",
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
        messageID: "msg_rpc",
      }
    },
  })
  return {
    register: registrar.register,
    cleanup() {
      journal.close()
      if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
    },
  }
}

/** Point telemetry at a disposable data root so tests never touch an active host's plugin store. */
export function isolateTelemetry(): () => void {
  const dir = mkdtempSync(join(tmpdir(), "pdf-plugin-telemetry-"))
  const previous = process.env.XDG_DATA_HOME
  process.env.XDG_DATA_HOME = dir
  return () => {
    if (previous === undefined) delete process.env.XDG_DATA_HOME
    else process.env.XDG_DATA_HOME = previous
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Replace the temporary workspace's absolute path with a placeholder.
 *
 * A commit answers some paths as the CLI reports them, which are absolute because the confined path is what the
 * provider hands on. A recorded fixture must not embed one machine's temporary directory, so the workspace root is
 * written as `<workspace>` in both the recording and the replay.
 */
export function normaliseWorkspace<T>(value: T, workspaceDir: string): T {
  const text = JSON.stringify(value).split(workspaceDir).join("<workspace>")
  return JSON.parse(text) as T
}

export function recordingBus(): { readonly bus: Bus; readonly emitted: Array<{ readonly event: string; readonly data: unknown }> } {
  const emitted: Array<{ readonly event: string; readonly data: unknown }> = []
  const bus: Bus = {
    name: "pdf",
    async emit(event, data): Promise<BusEmitResult> {
      emitted.push({ event, data })
      return { ok: true }
    },
  }
  return { bus, emitted }
}

export function callFor(options: { readonly bus?: Bus; readonly plan?: unknown; readonly signal?: AbortSignal } = {}): MethodCall {
  return {
    sessionID: "ses_test",
    agent: "build",
    messageID: "msg_test",
    id: "call_test",
    signal: options.signal ?? new AbortController().signal,
    progress: async () => undefined,
    account: "default",
    bus: options.bus ?? recordingBus().bus,
    unguardedAgents: async () => ({ ok: true, agents: [] }),
    door: "codemode",
    traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    ...(options.plan === undefined ? {} : { plan: options.plan }),
  }
}

export function runtimeFor(workspace: Workspace, status?: BinaryStatus): {
  readonly deps: HandlerDeps
  readonly calls: RecordedCall[]
  readonly handlers: ReturnType<typeof handlersFor>
} {
  const { provider, calls } = createFakePdfProvider(status === undefined ? {} : { status })
  const deps: HandlerDeps = {
    workspace,
    provider,
    manifest,
    version,
    hostVersion: "2.6.7",
  }
  return { deps, calls, handlers: handlersFor(deps) }
}

export function run(
  handlers: ReturnType<typeof handlersFor>,
  method: string,
  input: Readonly<Record<string, unknown>>,
  options: { readonly bus?: Bus; readonly plan?: unknown } = {},
): Promise<unknown> {
  const handler = handlers[method]
  if (handler === undefined) throw new Error(`missing handler ${method}`)
  return handler.run(input, callFor(options))
}
