/**
 * Deterministic test helpers: a fake `PdfProvider`, a fake `darkline` executable that validates its own command line
 * against the pinned upstream clap definitions, and `MethodCall` wiring.
 *
 * The fake binary is deliberately strict. It knows every command path and every flag
 * `anomalyco/darkline@9709f6dc7c790b9cce61b83821996efe228cff5f` accepts (`apps/cli/src/cmd/`), the positional arity
 * of each, and the positional order, so a wrong flag, a wrong flag spelling, or a query passed before the file makes it
 * exit with clap's own `invalid_argument` status 2 rather than answering. A test that only checks the arguments the
 * plugin produced could pass while the real CLI rejected them; this one cannot.
 */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Bus, BusEmitResult } from "@we-the-rebel-alliance/plugin-contract/bus"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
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
const FAKE_SOURCE = `#!${process.execPath}
const args = process.argv.slice(2);
const fail = (code, message) => {
  process.stderr.write(JSON.stringify({ schema: "reader.error/1", error: { code, message } }) + "\\n");
  process.exit(code === "invalid_argument" ? 2 : 6);
};
if (args[0] === "--version") {
  process.stdout.write("darkline 1.0.0-fake\\n");
  process.exit(0);
}
const COMMANDS = {
  "info": { flags: ["--pages", "--no-analysis", "--no-structure", "--sizes", "--colors", "--standards"], min: 1, max: 1 },
  "outline": { flags: ["--pages", "--flat"], min: 1, max: 1 },
  "links": { flags: ["--pages", "--no-text"], min: 1, max: 1 },
  "annotations": { flags: ["--pages", "--type", "--no-raw", "--markup-only", "--decode"], min: 1, max: 1 },
  "forms": { flags: ["--pages", "-p", "--filled"], min: 1, max: 1 },
  "layers": { flags: ["--pages"], min: 1, max: 1 },
  "attachments": { flags: ["--pages"], min: 1, max: 1 },
  "fonts": { flags: ["--pages"], min: 1, max: 1 },
  "standards": { flags: [], min: 1, max: 1 },
  "watermarks": { flags: ["--remove", "-o", "--output"], min: 1, max: 1 },
  "text": { flags: ["--pages", "--format", "-f", "--layout", "--detail", "--ocr", "--lang", "--fast", "--dpi"], min: 1, max: 1 },
  "words": { flags: ["--pages", "--ocr", "--lang", "--fast", "--dpi"], min: 1, max: 1 },
  "ocr": { flags: ["--pages", "--force", "--lang", "--fast", "--dpi"], min: 1, max: 1 },
  "search": { flags: ["--pages", "--regex", "-e", "--case-sensitive", "-s", "--whole-word", "-w", "--ignore-diacritics", "--context", "--max-hits", "--ocr", "--lang", "--fast", "--dpi"], min: 2, max: 2, files: 1 },
  "find": { flags: ["--pages", "--pattern", "--regex", "-e", "--case-sensitive", "-s", "--whole-word", "-w", "--ignore-diacritics", "--detail", "--max"], min: 1, max: 2, files: 1, exclusive: [["--pattern"], "query"] },
  "grep": { flags: ["--pages", "-F", "--fixed-strings", "-i", "--ignore-case", "-w", "--word", "-c", "--count", "-l", "--files-with-matches", "-m", "--max-count"], min: 2, max: 64, files: "rest", fileOffset: 1 },
  "diff": { flags: ["--pages", "--pages-b", "--dpi", "--threshold", "--min-pixels", "-o", "--schema"], min: 2, max: 2 },
  "textdiff": { flags: ["--pages", "--pages-b", "-C", "--context", "--exact", "-i", "--ignore-case"], min: 2, max: 2 },
  "render": { flags: ["-o", "--output", "--sheet", "--pages", "--format", "--dpi", "--scale", "--thumbnail", "--quality", "--dark-pages", "--background", "--columns"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "split": { flags: ["--every", "--at", "--ranges", "-o", "--output", "--outline", "--dry-run"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "merge": { flags: ["-o", "--output", "--outline", "--no-forms", "--no-attachments", "--dry-run"], min: 1, max: 64, requires: [["-o", "--output"]] },
  "pages": { flags: ["--pages", "--delete", "--reverse", "--rotate", "--rotate-pages", "--insert-blank", "--blank-count", "--size", "--outline", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "rotate": { flags: ["-d", "--degrees", "--absolute", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "crop": { flags: ["--box", "--margins", "--auto", "--padding", "--reset", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "resize": { flags: ["--size", "--center", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"], ["--size"]] },
  "compress": { flags: ["--images", "--max-dpi", "--quality", "--target", "--force", "--linearize", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "repair": { flags: ["--check", "-o", "--output"], min: 1, max: 1, exclusive: [["--check"], "-o"] },
  "images-to-pdf": { flags: ["-o", "--output", "--page-size", "--dpi", "--margin", "--landscape", "--dry-run"], min: 1, max: 64, requires: [["-o", "--output"]] },
  "nup": { flags: ["--per-sheet", "--sheet", "--landscape", "--order", "--gutter", "--margin", "--no-auto-rotate", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "booklet": { flags: ["--sheet", "--rtl", "--gutter", "--margin", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "margins": { flags: ["--top", "--right", "--bottom", "--left", "--all", "--centre", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "header-footer": { flags: ["--top-left", "--top-center", "--top-right", "--bottom-left", "--bottom-center", "--bottom-right", "--date", "--size", "--margin", "--opacity", "--skip-first", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "greyscale": { flags: ["--no-markup", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "pdfa": { flags: ["--check", "-o", "--output"], min: 1, max: 1, exclusive: [["--check"], "-o"] },
  "accessibility-repair": { flags: ["--title", "--lang", "--alt", "--decorative", "--no-auto", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "export": { flags: ["--to", "-o", "--output", "--images", "--images-dir", "--page-markers", "--front-matter", "--text-mode", "--page-breaks", "--keep-furniture", "--tables", "--sheets", "--pages", "--ocr", "--lang", "--fast", "--dpi"], min: 1, max: 1, requires: [["-o", "--output"], ["--to"]] },
  "annotate add": { flags: ["--page", "-p", "--type", "--box", "--text", "--color", "--fill", "--opacity", "--width", "--dash", "--size", "--align", "--author", "--subject", "--date", "--layer", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"], ["--page", "-p"], ["--type"]] },
  "stamp": { flags: ["--text", "-t", "--diagonal", "--annotation", "--position", "--size", "--font", "--color", "--opacity", "--rotate", "--margin", "--under", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"], ["--text", "-t"]] },
  "number": { flags: ["--format", "--start", "--bates", "--digits", "--position", "--size", "--font", "--color", "--opacity", "--margin", "--under", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "link add": { flags: ["--page", "-p", "--box", "--uri", "--goto-page", "--dest", "--fit", "--left", "--top", "--zoom", "--highlight", "--border-width", "--border-color", "--layer", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"], ["--page", "-p"], ["--box"]] },
  "metadata set": { flags: ["--title", "--author", "--subject", "--keywords", "--creator", "--producer", "--creation-date", "--modification-date", "--set", "--unset", "--clear", "--strip-xmp", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "form fill": { flags: ["-o", "--output", "--set", "--json-values", "--no-scripts", "--script-date", "--script-seed"], min: 1, max: 1, requires: [["-o", "--output"], ["--set", "--json-values"]] },
  "form flatten": { flags: ["-o", "--output", "--pages", "-p", "--annotations"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "redact": { flags: ["--text", "--pattern", "--regex", "--area", "--id", "--pages", "--fill", "--allow-incomplete", "--remove-hidden", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"], ["--text", "--pattern", "--regex", "--area", "--id"]] }
};
const globals = [];
let i = 0;
const words = [];
while (i < args.length && !args[i].startsWith("-")) { words.push(args[i]); i += 1; }
const two = words.length >= 2 ? words.slice(0, 2).join(" ") : null;
const key = two !== null && COMMANDS[two] !== undefined ? two : words[0];
const spec = COMMANDS[key];
if (spec === undefined) fail("invalid_argument", "unrecognized subcommand");
const consumed = key.split(" ").length;
const flags = [];
const positionals = [];
let afterSeparator = false;
for (; i < args.length; i += 1) {
  const arg = args[i];
  if (!afterSeparator && arg === "--") { afterSeparator = true; continue; }
  if (!afterSeparator && (arg === "--json" || arg === "--quiet")) { globals.push(arg); continue; }
  if (!afterSeparator && arg.startsWith("-") && arg !== "-") {
    const name = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
    if (!spec.flags.includes(name)) fail("invalid_argument", key + " has no such flag: " + name);
    flags.push(name);
    continue;
  }
  positionals.push(arg);
}
for (const group of spec.requires ?? []) {
  if (!group.some((name) => flags.includes(name))) fail("invalid_argument", key + " requires " + group.join(" or "));
}
for (const [flag, other] of spec.exclusive ?? []) {
  if (flags.includes(flag) && (other === "query" ? positionals.length > spec.files : flags.includes(other))) fail("invalid_argument", key + " refuses " + flag + " with " + other);
}
if (positionals.length < spec.min || positionals.length > spec.max) fail("invalid_argument", key + " takes " + spec.min + "-" + spec.max + " positionals, not " + positionals.length);
if (spec.files !== undefined) {
  const offset = spec.fileOffset ?? 0;
  const count = spec.files === "rest" ? positionals.length - offset : spec.files;
  for (let f = offset; f < offset + count; f += 1) {
    try {
      if (!require("node:fs").statSync(positionals[f]).isFile()) fail("invalid_argument", "not a file: " + positionals[f]);
    } catch {
      fail("invalid_argument", "not a file: " + positionals[f]);
    }
  }
}
const sub = key.split(" ")[0];
const first = positionals[0] ?? "";
const structured = globals.includes("--json");
const formatArg = args.find((arg) => arg.startsWith("--format="));
const format = formatArg === undefined ? "plain" : formatArg.slice("--format=".length);

// Upstream's own exit statuses, reached the way upstream reaches them: by what the document is.
if (first.endsWith("invalid.pdf")) fail("invalid_argument", "that page is not in the document");
if (first.endsWith("encrypted.pdf")) {
  process.stderr.write(JSON.stringify({ schema: "reader.error/1", error: { code: "encrypted", message: "document is encrypted" } }) + "\\n");
  process.exit(5);
}

// grep exits 1 when nothing matched, having printed every matching line it found (here: none).
if (sub === "grep" && positionals[0] === "NO_MATCH_SENTINEL") process.exit(1);

// diff, textdiff and repair --check print their whole answer and then exit 1 when they found something to report:
// a difference, or damage. The exit status is not a failure, and the JSON on stdout is the answer.
if (sub === "diff" || sub === "textdiff") {
  const differs = (positionals[1] ?? "").includes("different");
  if (structured) {
    process.stdout.write(JSON.stringify({
      schema: "reader." + sub + "/1",
      command: key,
      args,
      flags,
      positionals,
      identical: !differs,
      changes: differs ? 1 : 0,
      summary: { inserts: 0, deletes: 0, changes: differs ? 1 : 0, moves: 0, text: differs ? 1 : 0, pages: 0, graphics: 0, forms: 0, annotations: 0 }
    }) + "\\n");
  } else {
    process.stdout.write((differs ? "1 difference" : "no differences") + "\\n");
  }
  process.exit(differs ? 1 : 0);
}
if (sub === "repair" && flags.includes("--check")) {
  const damaged = first.includes("damaged");
  if (structured) {
    process.stdout.write(JSON.stringify({
      schema: "reader.repair/1",
      command: key,
      args,
      flags,
      positionals,
      damaged,
      repairs: damaged ? [{ kind: "xref", description: "rebuilt the cross-reference table" }] : [],
      pages_found: 3,
      objects_lost: 0
    }) + "\\n");
  } else {
    process.stdout.write((damaged ? "damaged:   yes" : "damaged:   no") + "\\n");
  }
  process.exit(damaged ? 1 : 0);
}

if (sub === "text") {
  // Upstream overrides --format to JSON whenever --json is passed, so a Markdown request that carries it answers
  // page records instead of prose. A test can therefore see whether --json was left off.
  if (structured) {
    const base = { schema: "reader.text/1", command: key, args, flags, positionals, format: "json" };
    process.stdout.write(JSON.stringify({ ...base, page: 1, text: "Page 1 text" }) + "\\n");
    process.stdout.write(JSON.stringify({ ...base, page: 2, text: "Page 2 text" }) + "\\n");
    process.exit(0);
  }
  // text --format markdown writes Markdown prose, and that is what the provider wraps.
  if (format === "markdown") {
    process.stdout.write("# Page 1\\n\\nPage 1 text\\n\\n# Page 2\\n\\nPage 2 text\\n");
    process.exit(0);
  }
  process.stdout.write("Page 1 text\\fPage 2 text\\n");
  process.exit(0);
}
process.stdout.write(JSON.stringify({
  schema: "reader." + sub + "/1",
  command: key,
  args,
  flags,
  positionals,
  envOcrModels: process.env.READER_OCR_MODELS ?? null,
  envLog: process.env.READER_LOG ?? null,
  envDummyUnwanted: process.env.DUMMY_ENV_VAR ?? null
}) + "\\n");
`

/** Write the strict fake `darkline` executable. */
export function writeFakeDarklineScript(dir: string): string {
  const script = join(dir, "darkline")
  writeFileSync(script, FAKE_SOURCE)
  chmodSync(script, 0o755)
  return script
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
    hostVersion: "2.6.4",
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
