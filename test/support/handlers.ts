/**
 * Deterministic test helpers: fake `PdfProvider`, fake `darkline` executable script generator, and `MethodCall` wiring.
 */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Bus, BusEmitResult } from "@we-the-rebel-alliance/plugin-contract/bus"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Workspace } from "../../src/confine.ts"
import { handlersFor, type HandlerDeps } from "../../src/handlers/index.ts"
import { manifest, version } from "../../src/manifest.ts"
import type { BinaryStatus, PdfProvider } from "../../src/provider/types.ts"

export interface RecordedCall {
  readonly op: string
  readonly req: unknown
}

export function createTempWorkspace(prefix = "pdf-plugin-ws-"): {
  readonly dir: string
  readonly workspace: Workspace
  readonly cleanup: () => void
} {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  writeFileSync(join(dir, "sample.pdf"), "%PDF-1.7\n1 0 obj<<>>endobj\n")
  writeFileSync(join(dir, "other.pdf"), "%PDF-1.7\n2 0 obj<<>>endobj\n")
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
          ocrModelsAvailable: true,
          ocrModelsDir: "/opt/metal/share/darkline/ocr-models",
        }
      )
    },
    async info(_ws, req) {
      calls.push({ op: "info", req })
      return {
        file: req.file,
        info: {
          schema: "reader.info/1",
          page_count: 3,
          title: "Quarterly Report",
          encrypted: false,
        },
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
      return {
        schema: "reader.render/1",
        files: [`${req.outDir}/page-001.${req.format ?? "png"}`],
      }
    },
    async transform(_ws, req) {
      calls.push({ op: "transform", req })
      return {
        schema: "reader.write/1",
        op: req.op,
        outPath: req.outPath,
      }
    },
    async exportPdf(_ws, req) {
      calls.push({ op: "export", req })
      return {
        schema: "reader.export/1",
        format: req.format,
        outPath: req.outPath,
      }
    },
    async annotate(_ws, req) {
      calls.push({ op: "annotate", req })
      return {
        schema: "reader.write/1",
        op: req.op,
        outPath: req.outPath,
      }
    },
    async form(_ws, req) {
      calls.push({ op: "form", req })
      return {
        schema: "reader.write/1",
        op: req.op,
        outPath: req.outPath,
      }
    },
    async redact(_ws, req) {
      calls.push({ op: "redact", req })
      return {
        schema: "reader.write/1",
        outPath: req.outPath,
        redactedCount: 2,
      }
    },
  }
  return { provider, calls }
}

/** Write a deterministic fake `darkline` executable script for real `execFile` runner tests. */
export function writeFakeDarklineScript(dir: string): string {
  const script = join(dir, "darkline")
  writeFileSync(
    script,
    `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "--version") {
  process.stdout.write("darkline 1.0.0-fake\\n");
  process.exit(0);
}
const sub = args[0];
if (args.includes("--simulate-exit-2")) {
  process.stderr.write(JSON.stringify({ schema: "reader.error/1", error: { code: "invalid_argument", message: "bad flag", hint: "fix it" } }) + "\\n");
  process.exit(2);
}
if (args.includes("--simulate-exit-5")) {
  process.stderr.write(JSON.stringify({ schema: "reader.error/1", error: { code: "encrypted", message: "document is encrypted" } }) + "\\n");
  process.exit(5);
}
if (sub === "text") {
  process.stdout.write(JSON.stringify({ schema: "reader.text/1", page: 1, text: "Page 1 text" }) + "\\n");
  process.stdout.write(JSON.stringify({ schema: "reader.text/1", page: 2, text: "Page 2 text" }) + "\\n");
  process.exit(0);
}
process.stdout.write(JSON.stringify({
  schema: "reader." + sub + "/1",
  args,
  envOcrModels: process.env.READER_OCR_MODELS ?? null,
  envLog: process.env.READER_LOG ?? null,
  envDummyUnwanted: process.env.DUMMY_ENV_VAR ?? null
}) + "\\n");
`,
  )
  chmodSync(script, 0o755)
  return script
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
    hostVersion: "2.5.1",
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
