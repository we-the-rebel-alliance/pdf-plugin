/**
 * Repository-owned behavioural checks for v2: all 17 methods and 6 actions, effect-free previews, real
 * disposable file changes through the strict fake Darkline CLI, page citations, optional OCR, workspace escapes and
 * the pinned Darkline and OCR metadata.
 */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync, writeSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { RegisterError } from "@we-the-rebel-alliance/plugin-contract/register"
import { confinePath, type Workspace } from "../../src/confine.ts"
import { handlersFor, type HandlerDeps } from "../../src/handlers/index.ts"
import { manifest, version } from "../../src/manifest.ts"
import { readOptions } from "../../src/options.ts"
import { createDarklineProvider } from "../../src/provider/darkline.ts"
import { beginCommitStage } from "../../src/provider/staging.ts"
import { DarklineRunner } from "../../src/provider/runner.ts"
import type { PdfProvider } from "../../src/provider/types.ts"
import { MAX_OUTPUT_FILES, MAX_STAGED_BYTES, reviewFor } from "../../src/validation.ts"
import { createTempWorkspace, makeMinimalPdf, run, runtimeFor, writeFakeDarklineScript } from "../support/handlers.ts"

/** A runtime driving the real provider and runner through the strict fake binary. */
function cliRuntime(
  workspace: Workspace,
  options: { readonly writeOutputs?: boolean; readonly ocrModelsDir?: string } = {},
): {
  readonly handlers: ReturnType<typeof handlersFor>
  readonly calls: string[]
} {
  const bin = writeFakeDarklineScript(workspace.directory, { writeOutputs: options.writeOutputs === true })
  const runner = new DarklineRunner({
    options: readOptions({
      binaryPath: bin,
      ...(options.ocrModelsDir === undefined ? {} : { ocrModelsDir: options.ocrModelsDir }),
    }),
  })
  const base = createDarklineProvider(runner)
  const calls: string[] = []
  const provider = new Proxy(base, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver)
      if (typeof value !== "function") return value
      return (...args: unknown[]) => {
        if (property !== "status") calls.push(String(property))
        return value.apply(target, args)
      }
    },
  }) as PdfProvider
  const deps: HandlerDeps = { workspace, provider, manifest, version, hostVersion: "2.6.7" }
  return { handlers: handlersFor(deps), calls }
}

/** Every file in the disposable workspace, with its bytes, for effect-free preview assertions. */
function snapshot(dir: string): Readonly<Record<string, string>> {
  const files: Record<string, string> = {}
  const walk = (relative: string): void => {
    const at = relative === "" ? dir : join(dir, relative)
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const child = relative === "" ? entry.name : `${relative}/${entry.name}`
      if (entry.isDirectory()) walk(child)
      else if (entry.isFile()) files[child] = readFileSync(join(dir, child), "latin1")
    }
  }
  walk("")
  return files
}

test("all 17 methods are declared and all 6 actions preview with no effect and then commit their file changes", async () => {
  const ws = createTempWorkspace("pdf-behaviour-actions-")
  try {
    const { handlers, calls } = cliRuntime(ws.workspace, { writeOutputs: true })
    assert.equal(Object.keys(manifest.methods).length, 17)
    assert.deepEqual(Object.keys(handlers).sort(), Object.keys(manifest.methods).sort())
    assert.equal(manifest.actions.length, 6)

    const sourceBefore = readFileSync(join(ws.dir, "synthetic.pdf"), "utf8")
    const scenarios: ReadonlyArray<{
      readonly plan: string
      readonly commit: string
      readonly input: Readonly<Record<string, unknown>>
      readonly verify: (dir: string) => void
    }> = [
      {
        plan: "plan_render",
        commit: "render",
        input: {
          file: "synthetic.pdf",
          output: "outputs/render/page-{page}.png",
          sheet: "outputs/render/sheet.png",
          pages: "1-2",
        },
        verify(dir) {
          assert.equal(readFileSync(join(dir, "outputs/render/page-1.png"), "utf8"), "synthetic-render page 1 of synthetic.pdf")
          assert.equal(readFileSync(join(dir, "outputs/render/page-2.png"), "utf8"), "synthetic-render page 2 of synthetic.pdf")
          assert.equal(readFileSync(join(dir, "outputs/render/sheet.png"), "utf8"), "synthetic-contact-sheet")
        },
      },
      {
        plan: "plan_transform",
        commit: "transform",
        input: { op: "merge", files: ["synthetic.pdf", "other.pdf"], outPath: "outputs/merged.pdf" },
        verify(dir) {
          const merged = readFileSync(join(dir, "outputs/merged.pdf"), "utf8")
          assert.match(merged, /^merge /)
          assert.match(merged, /synthetic\.pdf/)
        },
      },
      {
        plan: "plan_export",
        commit: "export",
        input: { file: "figures.pdf", to: "md", outPath: "outputs/report.md" },
        verify(dir) {
          assert.match(readFileSync(join(dir, "outputs/report.md"), "utf8"), /^export /)
          assert.equal(readFileSync(join(dir, "outputs/report_images/image-1.png"), "utf8"), "synthetic-figure")
        },
      },
      {
        plan: "plan_annotate",
        commit: "annotate",
        input: { op: "stamp", file: "synthetic.pdf", outPath: "outputs/stamped.pdf", text: "DRAFT" },
        verify(dir) {
          assert.match(readFileSync(join(dir, "outputs/stamped.pdf"), "utf8"), /^stamp /)
        },
      },
      {
        plan: "plan_form",
        commit: "form",
        input: { op: "fill", file: "synthetic.pdf", outPath: "outputs/filled.pdf", fields: { name: "Ada", approved: true } },
        verify(dir) {
          const filled = readFileSync(join(dir, "outputs/filled.pdf"), "utf8")
          assert.match(filled, /fields: name=Ada; approved=true/)
          assert.match(filled, /flags: .*--no-scripts/)
        },
      },
      {
        plan: "plan_redact",
        commit: "redact",
        input: {
          file: "synthetic.pdf",
          outPath: "outputs/redacted.pdf",
          text: ["SECRET-PDF-42"],
          pattern: ["email"],
        },
        verify(dir) {
          const redacted = readFileSync(join(dir, "outputs/redacted.pdf"), "utf8")
          assert.equal(redacted.includes("SECRET-PDF-42"), false)
          assert.equal(redacted.includes("ada@example.test"), false)
          assert.equal(redacted.includes("Ada Lovelace"), true)
          assert.match(redacted, /\[redacted\]/)
        },
      },
    ]

    for (const scenario of scenarios) {
      const before = snapshot(ws.dir)
      const callsBefore = calls.length
      const preview = (await run(handlers, scenario.plan, scenario.input)) as {
        readonly method: string
        readonly output: { readonly outputPath: string }
        readonly changes: readonly string[]
        readonly cost: string
        readonly trust: string
      }
      assert.equal(calls.length, callsBefore, `${scenario.plan} called the provider`)
      assert.deepEqual(snapshot(ws.dir), before, `${scenario.plan} changed the workspace`)
      assert.equal(preview.method, scenario.commit)
      assert.equal(preview.trust, "untrusted")
      assert.ok(preview.changes.length > 0)
      assert.match(preview.cost, /no external network call or fee/)

      const committed = (await run(handlers, scenario.commit, { planId: `plan_${scenario.commit}` }, { plan: preview })) as {
        readonly output: { readonly outputPath: string }
        readonly trust: string
      }
      assert.equal(committed.trust, "untrusted")
      assert.equal(calls[calls.length - 1], scenario.commit === "export" ? "exportPdf" : scenario.commit)
      scenario.verify(ws.dir)
    }

    // The synthetic source was never modified by any action.
    assert.equal(readFileSync(join(ws.dir, "synthetic.pdf"), "utf8"), sourceBefore)
  } finally {
    ws.cleanup()
  }
})

test("reads carry page citations and untrusted framing, and malformed or encrypted PDFs are refused", async () => {
  const ws = createTempWorkspace("pdf-behaviour-reads-")
  try {
    const { handlers } = cliRuntime(ws.workspace)
    const info = (await run(handlers, "info", { file: "synthetic.pdf" })) as Record<string, unknown>
    assert.equal(info.trust, "untrusted")

    const text = (await run(handlers, "text", { file: "synthetic.pdf" })) as {
      readonly trust: string
      readonly records: readonly { readonly page: number; readonly text: string }[]
    }
    assert.equal(text.trust, "untrusted")
    assert.deepEqual(text.records.map((record) => record.page), [1, 2])
    assert.equal(text.records[0]?.text, "Page 1 text")

    const markdown = (await run(handlers, "text", { file: "synthetic.pdf", format: "markdown" })) as {
      readonly trust: string
      readonly format: string
      readonly text: string
    }
    assert.equal(markdown.trust, "untrusted")
    assert.equal(markdown.format, "markdown")
    assert.equal((markdown as { schema?: string }).schema, "pdf.markdown/1")
    assert.match(markdown.text, /^<!-- page 1 -->[\s\S]*<!-- page 2 -->/)

    const found = (await run(handlers, "search", { mode: "find", files: ["synthetic.pdf"], query: "Ada" })) as {
      readonly trust: string
      readonly matches: readonly { readonly page: number; readonly text: string }[]
    }
    assert.equal(found.trust, "untrusted")
    assert.equal(found.matches[0]?.page, 1)
    assert.equal(found.matches[0]?.text, "Ada")

    const diff = (await run(handlers, "diff", { left: "sample.pdf", right: "other.pdf", textOnly: true })) as Record<string, unknown>
    assert.equal(diff.trust, "untrusted")

    writeFileSync(join(ws.dir, "invalid.pdf"), "%PDF")
    writeFileSync(join(ws.dir, "encrypted.pdf"), "%PDF")
    await assert.rejects(
      () => run(handlers, "text", { file: "invalid.pdf" }),
      (error: unknown) => error instanceof RegisterError && /INPUT_INVALID:/.test(error.message),
    )
    await assert.rejects(
      () => run(handlers, "text", { file: "encrypted.pdf" }),
      (error: unknown) => error instanceof RegisterError && /PERMISSION_DENIED:/.test(error.message),
    )
  } finally {
    ws.cleanup()
  }
})

test("OCR is optional: status stays ready without models, scanned text uses them when present, and absence is clear", async () => {
  const ws = createTempWorkspace("pdf-behaviour-ocr-")
  try {
    const withoutModels = cliRuntime(ws.workspace)
    const status = (await run(withoutModels.handlers, "status", {})) as {
      readonly state: string
      readonly nextStep: string | null
      readonly accounts: readonly unknown[]
    }
    assert.equal(status.state, "ready")
    assert.equal(status.nextStep, null)
    assert.deepEqual(status.accounts, [])

    const recordsOf = <T>(answer: { readonly records?: readonly T[] } & Record<string, unknown>): readonly T[] =>
      Array.isArray(answer.records) ? answer.records : [answer as unknown as T]
    const plain = (await run(withoutModels.handlers, "text", { file: "scanned.pdf" })) as {
      readonly records?: readonly { readonly page: number; readonly text: string }[]
      readonly page?: number
      readonly text?: string
    } & Record<string, unknown>
    const plainRecords = recordsOf<{ readonly page: number; readonly text: string }>(plain)
    assert.equal(plainRecords[0]?.page, 1)
    assert.equal(plainRecords[0]?.text, "")

    await assert.rejects(
      () => run(withoutModels.handlers, "text", { file: "scanned.pdf", ocr: "auto" }),
      (error: unknown) => error instanceof RegisterError && /UNAVAILABLE:/.test(error.message) && /OCR models are not installed/.test(error.message),
    )

    // The pinned detection and recognition pair is enough for OCR; optional models are not required.
    const models = join(ws.dir, "ocr-models")
    for (const id of ["PP-OCRv6_small_det", "PP-OCRv6_small_rec"]) {
      mkdirSync(join(models, id), { recursive: true })
      writeFileSync(join(models, id, "inference.onnx"), "synthetic-model")
      writeFileSync(join(models, id, "inference.yml"), "name: synthetic")
    }
    const withModels = cliRuntime(ws.workspace, { ocrModelsDir: models })
    const ready = (await run(withModels.handlers, "status", {})) as { readonly state: string; readonly nextStep: string | null }
    assert.equal(ready.state, "ready")
    assert.equal(ready.nextStep, null)

    const ocr = (await run(withModels.handlers, "text", { file: "scanned.pdf", ocr: "auto" })) as {
      readonly trust: string
      readonly records?: readonly { readonly page: number; readonly text: string; readonly ocr: string }[]
      readonly page?: number
      readonly text?: string
      readonly ocr?: string
    } & Record<string, unknown>
    assert.equal(ocr.trust, "untrusted")
    const ocrRecords = recordsOf<{ readonly page: number; readonly text: string; readonly ocr: string }>(ocr)
    assert.equal(ocrRecords[0]?.page, 1)
    assert.equal(ocrRecords[0]?.text, "OCR text for scanned page 1")
    assert.equal(ocrRecords[0]?.ocr, "auto")
  } finally {
    ws.cleanup()
  }
})

test("workspace reads, previews and outputs reject escapes and malformed paths before any provider call", async () => {
  const ws = createTempWorkspace("pdf-behaviour-limits-")
  try {
    const { handlers, calls } = runtimeFor(ws.workspace)
    const isInvalid = (code: string) => (error: unknown): boolean => error instanceof RegisterError && error.message.includes(`${code}:`)
    const escapes: ReadonlyArray<readonly [string, Readonly<Record<string, unknown>>]> = [
      ["info", { file: "../outside.pdf" }],
      ["text", { file: "/etc/passwd" }],
      ["search", { mode: "search", files: ["sample.pdf", "../outside.pdf"], query: "x" }],
      ["diff", { left: "sample.pdf", right: "../outside.pdf" }],
      ["plan_render", { file: "sample.pdf", output: "../outside/page-{page}.png" }],
      ["plan_render", { file: "sample.pdf", output: "outputs/page.png", sheet: "../outside/sheet.png" }],
      ["plan_transform", { op: "merge", files: ["sample.pdf"], outPath: "../outside.pdf" }],
      ["plan_transform", { op: "merge", files: ["../outside.pdf"], outPath: "outputs/merged.pdf" }],
      ["plan_export", { file: "sample.pdf", to: "md", outPath: "https://example.test/out.md" }],
      ["plan_annotate", { op: "stamp", file: "sample.pdf", outPath: ".git/out.pdf", text: "X" }],
      ["plan_form", { op: "flatten", file: "sample.pdf", outPath: "../outside.pdf" }],
      ["plan_redact", { file: "sample.pdf", outPath: "../outside.pdf", text: ["secret"] }],
      ["plan_redact", { file: "~/.ssh/id_rsa", outPath: "outputs/r.pdf", text: ["secret"] }],
    ]
    for (const [method, input] of escapes) {
      await assert.rejects(() => run(handlers, method, input), isInvalid("INPUT_INVALID"), `${method} accepted an escape`)
    }
    assert.equal(calls.length, 0, "a refused path reached the provider")
  } finally {
    ws.cleanup()
  }
})

test("the pinned Darkline and optional OCR metadata is internally consistent", () => {
  const pin = JSON.parse(readFileSync(new URL("../../manifest/darkline.json", import.meta.url), "utf8")) as {
    readonly schemaVersion: number
    readonly upstream: { readonly repository: string; readonly commit: string; readonly license: string; readonly rustToolchain: string }
    readonly targets: Record<string, { readonly triple: string; readonly binary: string; readonly static: boolean }>
    readonly ocrModels: { readonly variant: string; readonly license: string; readonly baseUrl: string; readonly files: ReadonlyArray<{ readonly model: string; readonly filename: string; readonly publishedName: string; readonly sha256: string }> }
  }
  assert.equal(pin.schemaVersion, 1)
  assert.equal(pin.upstream.repository, "anomalyco/darkline")
  assert.match(pin.upstream.commit, /^[0-9a-f]{40}$/)
  assert.equal(pin.upstream.commit, "f6120199e37b985e54ac7d2f604cccb632c9f616")
  assert.equal(pin.upstream.license, "MIT OR Apache-2.0")
  assert.ok(pin.upstream.rustToolchain.length > 0)
  for (const target of Object.values(pin.targets)) {
    assert.equal(target.binary, "darkline")
    assert.ok(target.triple.length > 0)
  }
  assert.equal(pin.ocrModels.variant, "fp16")
  assert.equal(pin.ocrModels.license, "Apache-2.0")
  assert.match(pin.ocrModels.baseUrl, /^https:\/\//)
  const models = new Set(pin.ocrModels.files.map((file) => file.model))
  assert.ok(models.has("PP-OCRv6_small_det"))
  assert.ok(models.has("PP-OCRv6_small_rec"))
  for (const file of pin.ocrModels.files) {
    assert.match(file.sha256, /^[0-9a-f]{64}$/)
    assert.ok(file.filename === "inference.onnx" || file.filename === "inference.yml")
    assert.ok(file.publishedName.length > 0)
  }
  const notices = readFileSync(new URL("../../THIRD-PARTY-NOTICES.md", import.meta.url), "utf8")
  assert.ok(notices.includes(pin.upstream.commit))
  assert.equal(existsSync(new URL("../../licenses/darkline-NOTICE.txt", import.meta.url)), true)
  assert.equal(existsSync(new URL("../../licenses/paddleocr-NOTICE.txt", import.meta.url)), true)
})

function scriptIn(dir: string, name: string, body: string): string {
  const file = join(dir, name)
  writeFileSync(file, `#!${process.execPath}\n${body}\n`)
  chmodSync(file, 0o755)
  return file
}

function hasWorkDir(dir: string): boolean {
  return readdirSync(dir).some((name) => name.startsWith(".pdf-plugin-work-"))
}

test("render templates verify expanded outputs, symlinks, overwrite intent and staged failures", async () => {
  const ws = createTempWorkspace("pdf-behaviour-render-template-")
  try {
    const outputs = join(ws.dir, "outputs")
    mkdirSync(outputs, { recursive: true })
    writeFileSync(join(outputs, "page-1.png"), "existing page")
    const { handlers, calls } = cliRuntime(ws.workspace, { writeOutputs: true })
    const sourceBefore = readFileSync(join(ws.dir, "synthetic.pdf"), "utf8")

    const preview = (await run(handlers, "plan_render", {
      file: "synthetic.pdf",
      output: "outputs/page-{page}.png",
      pages: "1,2",
    })) as { readonly changes: readonly string[]; readonly method: string }
    assert.equal(calls.length, 0)
    assert.ok(preview.changes.some((line) => line.includes('Overwrites existing file "outputs/page-1.png".')))
    assert.equal(readFileSync(join(outputs, "page-1.png"), "utf8"), "existing page")

    await run(handlers, "render", { planId: "plan_render_1" }, { plan: preview })
    assert.match(readFileSync(join(outputs, "page-1.png"), "utf8"), /synthetic-render page 1/)
    assert.match(readFileSync(join(outputs, "page-2.png"), "utf8"), /synthetic-render page 2/)
    assert.equal(readFileSync(join(ws.dir, "synthetic.pdf"), "utf8"), sourceBefore)
    assert.equal(hasWorkDir(ws.dir), false, "a completed render left its staging directory")

    // An expanded destination that is a symbolic link is refused at preview, and the link target is untouched.
    const keep = join(ws.dir, "keep.txt")
    writeFileSync(keep, "keep")
    symlinkSync(keep, join(outputs, "page-3.png"))
    const isInvalid = (error: unknown): boolean => error instanceof RegisterError && /INPUT_INVALID:/.test(error.message)
    await assert.rejects(
      () => run(handlers, "plan_render", { file: "synthetic.pdf", output: "outputs/page-{page}.png", pages: "1,3" }),
      isInvalid,
    )
    await assert.rejects(
      () => run(handlers, "plan_render", { file: "synthetic.pdf", output: "outputs/page-{page}.png" }),
      isInvalid,
    )
    assert.equal(readFileSync(keep, "utf8"), "keep")

    for (const output of [
      "outputs/bad-{evil}.png",
      "outputs/../escape-{page}.png",
      `outputs/${"x".repeat(260)}-{page}.png`,
      "{stem}.png",
      "{page}/out.png",
    ]) {
      await assert.rejects(() => run(handlers, "plan_render", { file: "synthetic.pdf", output }), isInvalid, output)
    }

    // A new destination that appeared after the preview is refused without overwriting it.
    const freshPreview = await run(handlers, "plan_render", {
      file: "synthetic.pdf",
      output: "outputs/new-{page}.png",
      pages: "1,2",
    })
    writeFileSync(join(outputs, "new-1.png"), "appeared after preview")
    await assert.rejects(
      () => run(handlers, "render", { planId: "plan_render_2" }, { plan: freshPreview }),
      (error: unknown) => error instanceof RegisterError && /PLAN_INVALID:/.test(error.message),
    )
    assert.equal(readFileSync(join(outputs, "new-1.png"), "utf8"), "appeared after preview")

    // An existing destination whose content changed after preview is refused and preserved.
    const changedPreview = await run(handlers, "plan_render", {
      file: "synthetic.pdf",
      output: "outputs/page-{page}.png",
      pages: "2",
    })
    writeFileSync(join(outputs, "page-2.png"), "changed after preview")
    await assert.rejects(
      () => run(handlers, "render", { planId: "plan_render_3" }, { plan: changedPreview }),
      (error: unknown) => error instanceof RegisterError && /PLAN_INVALID:/.test(error.message),
    )
    assert.equal(readFileSync(join(outputs, "page-2.png"), "utf8"), "changed after preview")

    // A provider failure after writing part of the staged output leaves the previous user file unchanged.
    writeFileSync(join(outputs, "fail-1.png"), "keep original")
    const failingBin = scriptIn(ws.dir, "darkline-partial-fail", `
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const outArg = args.find((arg) => arg.startsWith("-o="));
const target = outArg.slice(3).replace("{page}", "1");
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, "partial staged page");
process.stderr.write(JSON.stringify({ schema: "reader.error/1", error: { code: "unavailable", message: "synthetic failure after part write" } }) + "\\n");
process.exit(6);
`)
    const failingProvider = createDarklineProvider(new DarklineRunner({ options: readOptions({ binaryPath: failingBin }) }))
    const failingHandlers = handlersFor({ workspace: ws.workspace, provider: failingProvider, manifest, version, hostVersion: "2.6.7" })
    const failPreview = await run(failingHandlers, "plan_render", {
      file: "synthetic.pdf",
      output: "outputs/fail-{page}.png",
      pages: "1",
    })
    await assert.rejects(
      () => run(failingHandlers, "render", { planId: "plan_fail" }, { plan: failPreview }),
      (error: unknown) => error instanceof RegisterError && /UNAVAILABLE:/.test(error.message),
    )
    assert.equal(readFileSync(join(outputs, "fail-1.png"), "utf8"), "keep original")
    assert.equal(existsSync(join(outputs, "fail-2.png")), false)
    assert.equal(hasWorkDir(ws.dir), false)
    assert.equal(readFileSync(join(ws.dir, "synthetic.pdf"), "utf8"), sourceBefore)
  } finally {
    ws.cleanup()
  }
})

test("split templates verify part expansions, existing files, symlinks and changed targets", async () => {
  const ws = createTempWorkspace("pdf-behaviour-split-template-")
  try {
    const outputs = join(ws.dir, "outputs")
    mkdirSync(outputs, { recursive: true })
    writeFileSync(join(outputs, "synthetic-1.pdf"), "old part")
    const { handlers } = cliRuntime(ws.workspace, { writeOutputs: true })
    const isInvalid = (error: unknown): boolean => error instanceof RegisterError && /INPUT_INVALID:/.test(error.message)

    await assert.rejects(
      () => run(handlers, "plan_transform", { op: "split", files: ["synthetic.pdf"], outPath: "outputs/parts.pdf" }),
      isInvalid,
    )
    await assert.rejects(
      () => run(handlers, "plan_transform", { op: "split", files: ["synthetic.pdf"], outPath: "outputs/{evil}-{n}.pdf" }),
      isInvalid,
    )

    const preview = (await run(handlers, "plan_transform", {
      op: "split",
      files: ["synthetic.pdf"],
      outPath: "outputs/{stem}-{n}.pdf",
    })) as { readonly changes: readonly string[] }
    assert.ok(preview.changes.some((line) => line.includes('Overwrites existing file "outputs/synthetic-1.pdf".')))
    await run(handlers, "transform", { planId: "plan_split_1" }, { plan: preview })
    assert.match(readFileSync(join(outputs, "synthetic-1.pdf"), "utf8"), /synthetic-split part 1/)
    assert.match(readFileSync(join(outputs, "synthetic-2.pdf"), "utf8"), /synthetic-split part 2/)

    const keep = join(ws.dir, "keep-split.txt")
    writeFileSync(keep, "keep")
    symlinkSync(keep, join(outputs, "sym-1.pdf"))
    await assert.rejects(
      () => run(handlers, "plan_transform", { op: "split", files: ["synthetic.pdf"], outPath: "outputs/sym-{n}.pdf" }),
      isInvalid,
    )
    assert.equal(readFileSync(keep, "utf8"), "keep")

    // A new part appearing between preview and commit is refused without clobbering it.
    const freshPreview = await run(handlers, "plan_transform", {
      op: "split",
      files: ["synthetic.pdf"],
      outPath: "outputs/fresh-{n}.pdf",
    })
    writeFileSync(join(outputs, "fresh-1.pdf"), "appeared after preview")
    await assert.rejects(
      () => run(handlers, "transform", { planId: "plan_split_2" }, { plan: freshPreview }),
      (error: unknown) => error instanceof RegisterError && /PLAN_INVALID:/.test(error.message),
    )
    assert.equal(readFileSync(join(outputs, "fresh-1.pdf"), "utf8"), "appeared after preview")
    assert.equal(hasWorkDir(ws.dir), false)
  } finally {
    ws.cleanup()
  }
})

test("previews show exact form, metadata and header/footer values and refuse oversized values", async () => {
  const ws = createTempWorkspace("pdf-behaviour-exact-previews-")
  try {
    const { handlers, calls } = runtimeFor(ws.workspace)
    const form = (await run(handlers, "plan_form", {
      op: "fill",
      file: "synthetic.pdf",
      outPath: "outputs/filled.pdf",
      fields: { name: "Ada \"L\"\nline", approved: true },
    })) as { readonly changes: readonly string[] }
    assert.ok(form.changes.some((line) => line === 'Set form field "name" to "Ada \\"L\\"\\nline".'))
    assert.ok(form.changes.some((line) => line === 'Set form field "approved" to true.'))

    const metadata = (await run(handlers, "plan_annotate", {
      op: "metadata",
      file: "synthetic.pdf",
      outPath: "outputs/meta.pdf",
      title: "Quarterly \"Q1\"",
      author: "Ada Lovelace",
    })) as { readonly changes: readonly string[] }
    assert.ok(metadata.changes.some((line) => line === 'Set document metadata title to "Quarterly \\"Q1\\"".'))
    assert.ok(metadata.changes.some((line) => line === 'Set document metadata author to "Ada Lovelace".'))

    const headerFooter = (await run(handlers, "plan_annotate", {
      op: "header_footer",
      file: "synthetic.pdf",
      outPath: "outputs/headers.pdf",
      topLeft: "DRAFT {page}",
      bottomRight: "Confidential",
      date: "2026-12-22",
      skipFirst: true,
      pages: "2-3",
    })) as { readonly changes: readonly string[] }
    assert.ok(headerFooter.changes.some((line) => line === 'Set top-left header/footer text to "DRAFT {page}".'))
    assert.ok(headerFooter.changes.some((line) => line === 'Set bottom-right header/footer text to "Confidential".'))
    assert.ok(headerFooter.changes.some((line) => line.includes('date "2026-12-22"')))
    assert.ok(headerFooter.changes.some((line) => line.includes('pages "2-3"')))
    assert.ok(headerFooter.changes.some((line) => line.includes("skip first page")))

    const isInvalid = (error: unknown): boolean => error instanceof RegisterError && /INPUT_INVALID:/.test(error.message)
    const tooMany = Object.fromEntries(Array.from({ length: 17 }, (_unused, index) => [`f${index}`, `v${index}`]))
    await assert.rejects(
      () => run(handlers, "plan_form", { op: "fill", file: "synthetic.pdf", outPath: "outputs/x.pdf", fields: tooMany }),
      isInvalid,
    )
    await assert.rejects(
      () => run(handlers, "plan_form", { op: "fill", file: "synthetic.pdf", outPath: "outputs/x.pdf", fields: { name: "x".repeat(301) } }),
      isInvalid,
    )
    await assert.rejects(
      () => run(handlers, "plan_form", { op: "fill", file: "synthetic.pdf", outPath: "outputs/x.pdf", fields: { "a=b": "x" } }),
      isInvalid,
    )
    await assert.rejects(
      () => run(handlers, "plan_form", { op: "fill", file: "synthetic.pdf", outPath: "outputs/x.pdf" }),
      isInvalid,
    )
    await assert.rejects(
      () => run(handlers, "plan_form", { op: "flatten", file: "synthetic.pdf", outPath: "outputs/x.pdf", fields: { a: "x" } }),
      isInvalid,
    )
    await assert.rejects(
      () => run(handlers, "plan_form", { op: "fill", file: "synthetic.pdf", outPath: "outputs/x.pdf", fields: { a: "x" }, pages: "1" }),
      isInvalid,
    )
    await assert.rejects(
      () => run(handlers, "plan_annotate", { op: "metadata", file: "synthetic.pdf", outPath: "outputs/x.pdf" }),
      isInvalid,
    )
    await assert.rejects(
      () => run(handlers, "plan_annotate", { op: "header_footer", file: "synthetic.pdf", outPath: "outputs/x.pdf" }),
      isInvalid,
    )
    // A 300-character value made only of quotes escapes past the 500-character preview line limit.
    await assert.rejects(
      () => run(handlers, "plan_annotate", { op: "metadata", file: "synthetic.pdf", outPath: "outputs/x.pdf", title: '"'.repeat(300) }),
      isInvalid,
    )
    const exported = (await run(handlers, "plan_export", {
      file: "synthetic.pdf",
      to: "txt",
      outPath: "outputs/synthetic.txt",
    })) as { readonly changes: readonly string[] }
    assert.ok(exported.changes.some((line) => line.includes("creates a workspace copy")))
    assert.equal(calls.length, 0)
  } finally {
    ws.cleanup()
  }
})

test("invalid command variants and malformed redaction targets are refused before confirmation", async () => {
  const ws = createTempWorkspace("pdf-behaviour-validation-")
  try {
    const { handlers, calls } = runtimeFor(ws.workspace)
    const isInvalid = (error: unknown): boolean => error instanceof RegisterError && /INPUT_INVALID:/.test(error.message)
    const cases: ReadonlyArray<readonly [string, Readonly<Record<string, unknown>>]> = [
      ["plan_annotate", { op: "stamp", file: "synthetic.pdf", outPath: "outputs/a.pdf" }],
      ["plan_annotate", { op: "stamp", file: "synthetic.pdf", outPath: "outputs/a.pdf", text: "  " }],
      ["plan_annotate", { op: "link", file: "synthetic.pdf", outPath: "outputs/a.pdf", page: 1, uri: "https://example.test" }],
      ["plan_annotate", { op: "link", file: "synthetic.pdf", outPath: "outputs/a.pdf", page: 1, box: "1,2,3,4" }],
      ["plan_annotate", { op: "annotate", file: "synthetic.pdf", outPath: "outputs/a.pdf", page: 1 }],
      ["plan_annotate", { op: "annotate", file: "synthetic.pdf", outPath: "outputs/a.pdf", type: "highlight" }],
      ["plan_transform", { op: "rotate", files: ["synthetic.pdf"], outPath: "outputs/a.pdf" }],
      ["plan_transform", { op: "resize", files: ["synthetic.pdf"], outPath: "outputs/a.pdf" }],
      ["plan_transform", { op: "compress", files: ["synthetic.pdf"], outPath: "outputs/a.pdf", quality: 70 }],
      ["plan_transform", { op: "margins", files: ["synthetic.pdf"], outPath: "outputs/a.pdf" }],
      ["plan_transform", { op: "accessibility_repair", files: ["synthetic.pdf"], outPath: "outputs/a.pdf", noAuto: true }],
      ["plan_transform", { op: "repair", files: ["synthetic.pdf"], outPath: "outputs/a.pdf", checkOnly: true }],
      ["plan_transform", { op: "compress", files: ["synthetic.pdf"], outPath: "outputs/a.pdf", checkOnly: true }],
      ["plan_redact", { file: "synthetic.pdf", outPath: "outputs/r.pdf", area: ["1:72,96,200"] }],
      ["plan_redact", { file: "synthetic.pdf", outPath: "outputs/r.pdf", area: ["1-3:72,96,200,20"] }],
      ["plan_redact", { file: "synthetic.pdf", outPath: "outputs/r.pdf", area: ["1:72,96,0,20"] }],
      ["plan_redact", { file: "synthetic.pdf", outPath: "outputs/r.pdf", area: ["1:72,96,20,-5"] }],
      ["plan_redact", { file: "synthetic.pdf", outPath: "outputs/r.pdf" }],
      ["plan_export", { file: "synthetic.pdf", to: "txt", outPath: "outputs/e.txt", imagesDir: "outputs/figures" }],
      ["plan_export", { file: "synthetic.pdf", to: "md", outPath: "outputs/e.md", images: "none", imagesDir: "outputs/figures" }],
    ]
    for (const [method, input] of cases) {
      await assert.rejects(() => run(handlers, method, input), isInvalid, `${method}: ${JSON.stringify(input)}`)
    }
    assert.equal(calls.length, 0)
    assert.equal(existsSync(join(ws.dir, "outputs")), false)
  } finally {
    ws.cleanup()
  }
})

test("a failed install restores an overwritten file and removes earlier new output", async () => {
  const ws = createTempWorkspace("pdf-behaviour-rollback-")
  try {
    const outputs = join(ws.dir, "outputs")
    const locked = join(ws.dir, "locked")
    mkdirSync(outputs, { recursive: true })
    mkdirSync(locked, { recursive: true })
    writeFileSync(join(outputs, "report.md"), "original report")
    const { handlers } = cliRuntime(ws.workspace, { writeOutputs: true })
    const preview = (await run(handlers, "plan_export", {
      file: "figures.pdf",
      to: "md",
      outPath: "outputs/report.md",
      imagesDir: "locked",
    })) as { readonly changes: readonly string[] }
    assert.ok(preview.changes.some((line) => line.includes('Overwrites existing file "outputs/report.md".')))

    if (typeof process.getuid === "function" && process.getuid() !== 0) {
      chmodSync(locked, 0o555)
      try {
        await assert.rejects(
          () => run(handlers, "export", { planId: "plan_rollback" }, { plan: preview }),
          (error: unknown) => error instanceof RegisterError && /UNAVAILABLE:/.test(error.message),
        )
      } finally {
        chmodSync(locked, 0o755)
      }
      assert.equal(readFileSync(join(outputs, "report.md"), "utf8"), "original report")
      assert.deepEqual(readdirSync(locked), [])
      assert.equal(hasWorkDir(ws.dir), false)

      // A new output and its new parent folder are removed when a later install step fails.
      const freshPreview = await run(handlers, "plan_export", {
        file: "figures.pdf",
        to: "md",
        outPath: "newdir/report.md",
        imagesDir: "locked",
      })
      chmodSync(locked, 0o555)
      try {
        await assert.rejects(
          () => run(handlers, "export", { planId: "plan_rollback_new" }, { plan: freshPreview }),
          (error: unknown) => error instanceof RegisterError && /UNAVAILABLE:/.test(error.message),
        )
      } finally {
        chmodSync(locked, 0o755)
      }
      assert.equal(existsSync(join(ws.dir, "newdir")), false)
      assert.deepEqual(readdirSync(locked), [])
      assert.equal(hasWorkDir(ws.dir), false)
    }
  } finally {
    ws.cleanup()
  }
})

test("a changed input is reported as an uncertain outcome without retrying or installing output", async () => {
  const ws = createTempWorkspace("pdf-behaviour-input-change-")
  try {
    const mutating = scriptIn(ws.dir, "darkline-mutates-input", `
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const separator = args.indexOf("--");
const input = args[separator + 1];
const outArg = args.find((arg) => arg.startsWith("-o="));
const target = outArg.slice(3);
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, "staged output");
fs.appendFileSync(input, "\\nchanged by synthetic binary");
process.stdout.write(JSON.stringify({ schema: "reader.write/1", ok: true }) + "\\n");
`)
    const provider = createDarklineProvider(new DarklineRunner({ options: readOptions({ binaryPath: mutating }) }))
    const handlers = handlersFor({ workspace: ws.workspace, provider, manifest, version, hostVersion: "2.6.7" })
    const inputBefore = readFileSync(join(ws.dir, "synthetic.pdf"), "utf8")
    const preview = await run(handlers, "plan_redact", {
      file: "synthetic.pdf",
      outPath: "outputs/redacted.pdf",
      text: ["SECRET-PDF-42"],
    })
    await assert.rejects(
      () => run(handlers, "redact", { planId: "plan_uncertain" }, { plan: preview }),
      (error: unknown) => error instanceof RegisterError && /UNAVAILABLE:/.test(error.message) && /outcome is uncertain/.test(error.message) && /Do not retry/.test(error.message),
    )
    assert.equal(existsSync(join(ws.dir, "outputs", "redacted.pdf")), false)
    assert.notEqual(readFileSync(join(ws.dir, "synthetic.pdf"), "utf8"), inputBefore)
    assert.equal(hasWorkDir(ws.dir), false)
  } finally {
    ws.cleanup()
  }
})

test("staged commits keep file limits separate from maxOutputBytes and check free disk space first", async () => {
  const ws = createTempWorkspace("pdf-behaviour-stage-limits-")
  try {
    assert.equal(MAX_STAGED_BYTES, 2 * 1024 * 1024 * 1024)
    assert.equal(MAX_OUTPUT_FILES, 5_000)
    const inputBefore = readFileSync(join(ws.dir, "figures.pdf"), "utf8")
    const byteScript = scriptIn(ws.dir, "darkline-stage-bytes", `
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const out = args.find((arg) => arg.startsWith("-o=")).slice(3);
const figures = args.find((arg) => arg.startsWith("--images-dir=")).slice("--images-dir=".length);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.alloc(40000, "a"));
fs.mkdirSync(figures, { recursive: true });
fs.writeFileSync(path.join(figures, "image-1.png"), Buffer.alloc(30000, "b"));
process.stdout.write(JSON.stringify({ schema: "reader.export/1", ok: true }) + "\\n");
`)
    // A small stdout maxOutputBytes must not block staged output files larger than it.
    const byteProvider = createDarklineProvider(new DarklineRunner({ options: readOptions({ binaryPath: byteScript, maxOutputBytes: 65_536 }) }))
    const byteHandlers = handlersFor({ workspace: ws.workspace, provider: byteProvider, manifest, version, hostVersion: "2.6.7" })
    const bytePreview = await run(byteHandlers, "plan_export", {
      file: "figures.pdf",
      to: "md",
      outPath: "outputs/report.md",
      imagesDir: "outputs/figures-byte",
    })
    await run(byteHandlers, "export", { planId: "plan_byte_ok" }, { plan: bytePreview })
    assert.equal(existsSync(join(ws.dir, "outputs", "report.md")), true)
    assert.equal(existsSync(join(ws.dir, "outputs", "figures-byte", "image-1.png")), true)
    assert.equal(hasWorkDir(ws.dir), false)

    // The staged file byte limit itself is still enforced without installing partial outputs.
    const tightStage = beginCommitStage(ws.workspace, { maxStagedBytes: 65_536, timeoutMs: 120_000 }, [])
    try {
      const outDir = tightStage.subdir("out")
      writeFileSync(join(outDir, "a.bin"), Buffer.alloc(40_000, "a"))
      writeFileSync(join(outDir, "b.bin"), Buffer.alloc(30_000, "b"))
      assert.throws(
        () => tightStage.collect(outDir),
        (error: unknown) => error instanceof Error && /TOO_LARGE:/.test(error.message) && /staged file limit/.test(error.message),
      )
    } finally {
      tightStage.cleanup()
    }
    assert.equal(hasWorkDir(ws.dir), false)

    // A running command is stopped as soon as its files pass the limit, before it ends by itself.
    const running = beginCommitStage(ws.workspace, { maxStagedBytes: MAX_STAGED_BYTES, timeoutMs: 120_000 }, [], undefined, undefined, () => 100_000n)
    try {
      const outDir = running.subdir("out")
      await assert.rejects(
        () =>
          running.guard(undefined, (signal) => {
            writeFileSync(join(outDir, "a.bin"), Buffer.alloc(95_000, "a"))
            return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("stopped"))))
          }),
        (error: unknown) => error instanceof Error && /TOO_LARGE:/.test(error.message) && /90000 bytes/.test(error.message),
      )
    } finally {
      running.cleanup()
    }
    assert.equal(hasWorkDir(ws.dir), false)

    // Insufficient free disk space is rejected before work begins.
    const input = confinePath(ws.workspace, "figures.pdf", "read")
    assert.throws(
      () => beginCommitStage(ws.workspace, { maxStagedBytes: MAX_STAGED_BYTES, timeoutMs: 120_000 }, [input], undefined, undefined, () => BigInt(inputBefore.length - 1)),
      (error: unknown) => error instanceof Error && /TOO_LARGE:/.test(error.message) && /free/.test(error.message),
    )
    assert.equal(hasWorkDir(ws.dir), false)

    // When initial free space is smaller than the 2 GiB cap, staging enforces that initial free space too.
    const lowFreeStage = beginCommitStage(ws.workspace, { maxStagedBytes: MAX_STAGED_BYTES, timeoutMs: 120_000 }, [], undefined, undefined, () => 500n)
    try {
      const outDir = lowFreeStage.subdir("out")
      writeFileSync(join(outDir, "big.bin"), Buffer.alloc(600, "z"))
      assert.throws(
        () => lowFreeStage.collect(outDir),
        (error: unknown) => error instanceof Error && /TOO_LARGE:/.test(error.message) && /500-byte/.test(error.message),
      )
    } finally {
      lowFreeStage.cleanup()
    }
    assert.equal(hasWorkDir(ws.dir), false)

    // Staged files may exceed 256 up to 5,000, and fail closed past 5,000 without partial files.
    const countScript = scriptIn(ws.dir, "darkline-stage-count", `
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const out = args.find((arg) => arg.startsWith("-o=")).slice(3);
const figures = args.find((arg) => arg.startsWith("--images-dir=")).slice("--images-dir=".length);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, "text");
fs.mkdirSync(figures, { recursive: true });
for (let index = 0; index < 300; index += 1) fs.writeFileSync(path.join(figures, "image-" + index + ".png"), "x");
process.stdout.write(JSON.stringify({ schema: "reader.export/1", ok: true }) + "\\n");
`)
    const countProvider = createDarklineProvider(new DarklineRunner({ options: readOptions({ binaryPath: countScript }) }))
    const countHandlers = handlersFor({ workspace: ws.workspace, provider: countProvider, manifest, version, hostVersion: "2.6.7" })
    const countPreview = await run(countHandlers, "plan_export", {
      file: "figures.pdf",
      to: "md",
      outPath: "outputs/many.md",
      imagesDir: "outputs/figures-count",
    })
    await run(countHandlers, "export", { planId: "plan_count_300" }, { plan: countPreview })
    assert.equal(existsSync(join(ws.dir, "outputs", "many.md")), true)
    assert.equal(existsSync(join(ws.dir, "outputs", "figures-count", "image-299.png")), true)
    assert.equal(hasWorkDir(ws.dir), false)
    assert.equal(readFileSync(join(ws.dir, "figures.pdf"), "utf8"), inputBefore)
  } finally {
    ws.cleanup()
  }
})

test("split expansion mirrors upstream padding, repeated placeholders, selectors and exact commit sets", async () => {
  const ws = createTempWorkspace("pdf-behaviour-split-integrity-")
  try {
    const outputs = join(ws.dir, "outputs")
    mkdirSync(outputs, { recursive: true })
    writeFileSync(join(ws.dir, "twelve.pdf"), "%PDF-1.7 PAGES:12\n")
    const { handlers } = cliRuntime(ws.workspace, { writeOutputs: true })
    const isInvalid = (error: unknown): boolean => error instanceof RegisterError && /INPUT_INVALID:/.test(error.message)

    for (const input of [
      { op: "split", files: ["synthetic.pdf"], outPath: "outputs/x-{n}.pdf", every: 2, at: "2" },
      { op: "split", files: ["synthetic.pdf"], outPath: "outputs/x-{n}.pdf", at: "2", ranges: "1-2" },
      { op: "split", files: ["synthetic.pdf"], outPath: "outputs/x-{n}.pdf", every: 2, ranges: "1-2" },
      { op: "split", files: ["synthetic.pdf", "twelve.pdf"], outPath: "outputs/x-{n}.pdf" },
      { op: "split", files: ["synthetic.pdf"], outPath: "outputs/all.pdf" },
      { op: "split", files: ["twelve.pdf"], outPath: "outputs/dup-{start}.pdf", ranges: "1;1" },
    ]) {
      await assert.rejects(() => run(handlers, "plan_transform", input), isInvalid, JSON.stringify(input))
    }

    const padded = (await run(handlers, "plan_transform", {
      op: "split",
      files: ["twelve.pdf"],
      outPath: "outputs/part-{n}.pdf",
    })) as { readonly changes: readonly string[] }
    assert.ok(padded.changes.some((line) => line.includes('"outputs/part-01.pdf"') && line.includes('"outputs/part-12.pdf"')), padded.changes.join(" | "))
    await run(handlers, "transform", { planId: "plan_split_padded" }, { plan: padded })
    assert.match(readFileSync(join(outputs, "part-01.pdf"), "utf8"), /synthetic-split part 1/)
    assert.match(readFileSync(join(outputs, "part-12.pdf"), "utf8"), /synthetic-split part 12/)

    const combined = (await run(handlers, "plan_transform", {
      op: "split",
      files: ["twelve.pdf"],
      outPath: "outputs/range-{start}-to-{end}-{n}-{n}.pdf",
      every: 2,
    })) as { readonly changes: readonly string[] }
    assert.ok(combined.changes.some((line) => line.includes('"outputs/range-1-to-2-1-1.pdf"')))
    await run(handlers, "transform", { planId: "plan_split_combined" }, { plan: combined })
    assert.equal(existsSync(join(outputs, "range-11-to-12-6-6.pdf")), true)

    const ranges = (await run(handlers, "plan_transform", {
      op: "split",
      files: ["twelve.pdf"],
      outPath: "outputs/ranges-{n}-{start}-{end}.pdf",
      ranges: "1-2;5-7;10-12",
    })) as { readonly changes: readonly string[] }
    assert.ok(ranges.changes.some((line) => line.includes('"outputs/ranges-2-5-7.pdf"')))
    await run(handlers, "transform", { planId: "plan_split_ranges" }, { plan: ranges })
    assert.equal(existsSync(join(outputs, "ranges-3-10-12.pdf")), true)

    const at = (await run(handlers, "plan_transform", {
      op: "split",
      files: ["twelve.pdf"],
      outPath: "outputs/at-{n}-{start}.pdf",
      at: "3,6,9",
    })) as { readonly changes: readonly string[] }
    assert.ok(at.changes.some((line) => line.includes('"outputs/at-4-9.pdf"')))
    await run(handlers, "transform", { planId: "plan_split_at" }, { plan: at })
    assert.equal(existsSync(join(outputs, "at-1-1.pdf")), true)
    assert.equal(existsSync(join(outputs, "at-4-9.pdf")), true)

    // A single part needs no count placeholder and keeps its real source start page.
    const single = (await run(handlers, "plan_transform", {
      op: "split",
      files: ["twelve.pdf"],
      outPath: "outputs/only.pdf",
      ranges: "5-7",
    })) as { readonly changes: readonly string[] }
    assert.ok(single.changes.some((line) => line.includes('"outputs/only.pdf"')))
    await run(handlers, "transform", { planId: "plan_split_single" }, { plan: single })
    assert.match(readFileSync(join(outputs, "only.pdf"), "utf8"), /synthetic-split part 1/)

    const preview = await run(handlers, "plan_transform", {
      op: "split",
      files: ["synthetic.pdf"],
      outPath: "outputs/checked-{n}.pdf",
    })
    const missingScript = scriptIn(ws.dir, "darkline-split-missing", `
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (args.includes("info")) {
  process.stdout.write(JSON.stringify({ schema: "reader.info/1", page_count: 2 }) + "\\n");
  process.exit(0);
}
const out = args.find((arg) => arg.startsWith("-o=")).slice(3);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out.split("{n}").join("1"), "part one");
fs.writeFileSync(out.split("{n}").join("3"), "part three");
process.stdout.write(JSON.stringify({ schema: "reader.write/1", command: "split", outputs: [] }) + "\\n");
`)
    const missingProvider = createDarklineProvider(new DarklineRunner({ options: readOptions({ binaryPath: missingScript }) }))
    const missingHandlers = handlersFor({ workspace: ws.workspace, provider: missingProvider, manifest, version, hostVersion: "2.6.7" })
    const missingPreview = await run(missingHandlers, "plan_transform", {
      op: "split",
      files: ["synthetic.pdf"],
      outPath: "outputs/missing-{n}.pdf",
    })
    await assert.rejects(
      () => run(missingHandlers, "transform", { planId: "plan_split_missing" }, { plan: missingPreview }),
      (error: unknown) => error instanceof RegisterError && /UNAVAILABLE:/.test(error.message) && /missing missing-2\.pdf/.test(error.message),
    )
    assert.equal(existsSync(join(outputs, "missing-1.pdf")), false)
    assert.equal(existsSync(join(outputs, "missing-3.pdf")), false)
    assert.equal(hasWorkDir(ws.dir), false)

    const startPreview = await run(handlers, "plan_transform", {
      op: "split",
      files: ["synthetic.pdf"],
      outPath: "outputs/start-{start}.pdf",
    })
    await run(handlers, "transform", { planId: "plan_split_start" }, { plan: startPreview })
    assert.match(readFileSync(join(outputs, "start-1.pdf"), "utf8"), /synthetic-split part 1/)
    assert.match(readFileSync(join(outputs, "start-2.pdf"), "utf8"), /synthetic-split part 2/)
    assert.notEqual(preview, undefined)
  } finally {
    ws.cleanup()
  }
})

test("accessibility alt text is reviewed and committed exactly", async () => {
  const ws = createTempWorkspace("pdf-behaviour-alt-exact-")
  try {
    const fakeBin = writeFakeDarklineScript(ws.dir)
    const seen: string[][] = []
    const runner = new DarklineRunner({
      options: readOptions({ binaryPath: fakeBin }),
      exec: async (_file, args) => {
        seen.push([...args])
        const out = args.find((arg) => arg.startsWith("-o="))?.slice(3)
        if (out !== undefined) {
          mkdirSync(join(out, ".."), { recursive: true })
          writeFileSync(out, "synthetic accessibility output")
        }
        return { stdout: JSON.stringify({ schema: "reader.write/1", op: "accessibility_repair" }), stderr: "" }
      },
    })
    const provider = createDarklineProvider(runner)
    const handlers = handlersFor({ workspace: ws.workspace, provider, manifest, version, hostVersion: "2.6.7" })
    const alt = " 1 : 1 =Chart  "
    const preview = (await run(handlers, "plan_transform", {
      op: "accessibility_repair",
      files: ["synthetic.pdf"],
      outPath: "outputs/accessible.pdf",
      title: "Report",
      lang: "de-DE",
      alts: [alt],
      decoratives: [" 1 : 2 "],
      noAuto: true,
    })) as { readonly changes: readonly string[] }
    assert.ok(preview.changes.includes('Set figure alt text " 1 : 1 =Chart  ".'))
    assert.ok(preview.changes.includes('Mark figure " 1 : 2 " decorative.'))
    await run(handlers, "transform", { planId: "plan_accessibility" }, { plan: preview })
    const args = seen[0] ?? []
    assert.ok(args.includes("--alt= 1 : 1 =Chart  "), `alt text was not exact: ${args.join(" ")}`)
    assert.ok(args.includes("--decorative= 1 : 2 "))
    assert.ok(args.includes("--lang=de-DE"))
    assert.ok(args.includes("--no-auto"))
    assert.equal(existsSync(join(ws.dir, "outputs/accessible.pdf")), true)

    for (const bad of [
      {
        op: "accessibility_repair",
        files: ["synthetic.pdf"],
        outPath: "outputs/bad-alt.pdf",
        alts: ["1:1=   "],
      },
      {
        op: "accessibility_repair",
        files: ["synthetic.pdf"],
        outPath: "outputs/bad-lang.pdf",
        lang: "en_US",
      },
      {
        op: "accessibility_repair",
        files: ["synthetic.pdf"],
        outPath: "outputs/bad-deco.pdf",
        decoratives: ["0:2"],
      },
    ]) {
      await assert.rejects(
        () => run(handlers, "plan_transform", bad),
        (error: unknown) => error instanceof RegisterError && /INPUT_INVALID:/.test(error.message),
      )
    }
  } finally {
    ws.cleanup()
  }
})

test("overwrite review rejects same-byte inode replacement and same-size same-mtime edits", async () => {
  const ws = createTempWorkspace("pdf-behaviour-identity-binding-")
  try {
    const outputs = join(ws.dir, "outputs")
    mkdirSync(outputs, { recursive: true })
    const { handlers } = cliRuntime(ws.workspace, { writeOutputs: true })
    const isPlanInvalid = (error: unknown): boolean => error instanceof RegisterError && /PLAN_INVALID:/.test(error.message)

    const target = join(outputs, "redacted.pdf")
    writeFileSync(target, "same bytes")
    const firstPreview = await run(handlers, "plan_redact", {
      file: "synthetic.pdf",
      outPath: "outputs/redacted.pdf",
      text: ["SECRET-PDF-42"],
    })
    const originalStat = statSync(target)
    const replacement = join(outputs, "replacement.tmp")
    writeFileSync(replacement, "same bytes")
    utimesSync(replacement, originalStat.atime, originalStat.mtime)
    renameSync(replacement, target)
    assert.notEqual(statSync(target).ino, originalStat.ino)
    await assert.rejects(
      () => run(handlers, "redact", { planId: "plan_identity_1" }, { plan: firstPreview }),
      isPlanInvalid,
    )
    assert.equal(readFileSync(target, "utf8"), "same bytes")

    const editTarget = join(outputs, "edited.pdf")
    writeFileSync(editTarget, "AAAA")
    const editPreview = await run(handlers, "plan_redact", {
      file: "synthetic.pdf",
      outPath: "outputs/edited.pdf",
      text: ["SECRET-PDF-42"],
    })
    const before = statSync(editTarget)
    writeFileSync(editTarget, "BBBB")
    utimesSync(editTarget, before.atime, before.mtime)
    assert.equal(statSync(editTarget).size, before.size)
    assert.equal(statSync(editTarget).ino, before.ino)
    await assert.rejects(
      () => run(handlers, "redact", { planId: "plan_identity_2" }, { plan: editPreview }),
      isPlanInvalid,
    )
    assert.equal(readFileSync(editTarget, "utf8"), "BBBB")
    assert.equal(existsSync(join(ws.dir, "outputs", "redacted.pdf")), true)
    assert.equal(hasWorkDir(ws.dir), false)
  } finally {
    ws.cleanup()
  }
})

test("staging rollback preserves third-party replacements in deterministic interleavings", () => {
  const ws = createTempWorkspace("pdf-behaviour-interleaving-")
  try {
    const outputs = join(ws.dir, "outputs")
    mkdirSync(outputs, { recursive: true })
    const target = join(outputs, "report.txt")
    writeFileSync(target, "original")
    const planned = { relative: "outputs/report.txt", absolute: target, exists: true }
    const review = reviewFor([planned])
    const limits = { maxStagedBytes: 1024 * 1024, timeoutMs: 120_000 }

    // Interleaving 1: after install, external content replaces the new file; rollback must keep it and the backup.
    const afterInstall = beginCommitStage(ws.workspace, limits, [], review, (step, relative) => {
      if (step === "after-install" && relative === "outputs/report.txt") {
        const thirdParty = join(outputs, "third-party.tmp")
        writeFileSync(thirdParty, "third-party after install")
        renameSync(thirdParty, target)
        throw new Error("synthetic interruption after install")
      }
    })
    const stagedOne = join(afterInstall.subdir("out"), "new.txt")
    writeFileSync(stagedOne, "new content")
    assert.throws(
      () => afterInstall.finalize([{ staged: stagedOne, finalRelative: "outputs/report.txt" }]),
      (error: unknown) =>
        error instanceof Error &&
        /outcome is uncertain/.test(error.message) &&
        /Do not retry/.test(error.message) &&
        /modified after install/.test(error.message) &&
        /preserved that content/.test(error.message),
    )
    assert.equal(readFileSync(target, "utf8"), "third-party after install")
    assert.equal(readFileSync(join(afterInstall.directory.absolute, "backup", "file-0"), "utf8"), "original")
    assert.equal(existsSync(afterInstall.directory.absolute), true)

    // Interleaving 2: after backup, third-party content occupies the target; rollback must preserve both files.
    writeFileSync(target, "original two")
    const reviewTwo = reviewFor([planned])
    const afterBackup = beginCommitStage(ws.workspace, limits, [], reviewTwo, (step, relative) => {
      if (step === "after-backup" && relative === "outputs/report.txt") {
        writeFileSync(target, "third-party after backup")
        throw new Error("synthetic interruption after backup")
      }
    })
    const stagedTwo = join(afterBackup.subdir("out"), "new.txt")
    writeFileSync(stagedTwo, "new content two")
    assert.throws(
      () => afterBackup.finalize([{ staged: stagedTwo, finalRelative: "outputs/report.txt" }]),
      (error: unknown) =>
        error instanceof Error &&
        /outcome is uncertain/.test(error.message) &&
        /Do not retry/.test(error.message) &&
        /refused to replace it/.test(error.message) &&
        /kept the previous file/.test(error.message),
    )
    assert.equal(readFileSync(target, "utf8"), "third-party after backup")
    assert.equal(readFileSync(join(afterBackup.directory.absolute, "backup", "file-0"), "utf8"), "original two")
    assert.equal(existsSync(afterBackup.directory.absolute), true)
  } finally {
    ws.cleanup()
  }
})

test("rollback preserves same-size same-mtime edits and refuses pre-mutation interleavings", () => {
  const ws = createTempWorkspace("pdf-behaviour-rollback-interleavings-")
  const limits = { maxStagedBytes: 1024 * 1024, timeoutMs: 120_000 }
  try {
    const outputs = join(ws.dir, "outputs")
    mkdirSync(outputs, { recursive: true })

    // In-place edit after install: same inode, size and mtime, different bytes. Rollback must keep it.
    const edited = join(outputs, "edited.txt")
    writeFileSync(edited, "original")
    const editedPlanned = { relative: "outputs/edited.txt", absolute: edited, exists: true }
    const stageEdit = beginCommitStage(ws.workspace, limits, [], reviewFor([editedPlanned]), (step, relative) => {
      if (step === "after-install" && relative === "outputs/edited.txt") {
        const keep = statSync(edited)
        writeFileSync(edited, "external ed")
        utimesSync(edited, keep.atime, keep.mtime)
        assert.equal(statSync(edited).size, keep.size)
        assert.equal(statSync(edited).ino, keep.ino)
        throw new Error("synthetic interruption after external edit")
      }
    })
    const stagedEdit = join(stageEdit.subdir("out"), "edited.txt")
    writeFileSync(stagedEdit, "new content")
    assert.throws(
      () => stageEdit.finalize([{ staged: stagedEdit, finalRelative: "outputs/edited.txt" }]),
      (error: unknown) =>
        error instanceof Error &&
        /outcome is uncertain/.test(error.message) &&
        /Do not retry/.test(error.message) &&
        /modified after install/.test(error.message) &&
        /preserved that content/.test(error.message),
    )
    assert.equal(readFileSync(edited, "utf8"), "external ed")
    assert.equal(readFileSync(join(stageEdit.directory.absolute, "backup", "file-0"), "utf8"), "original")
    assert.equal(existsSync(stageEdit.directory.absolute), true)

    // Approved overwrite edited in place before backup: fail closed before the backup rename.
    const beforeTarget = join(outputs, "before-backup.txt")
    writeFileSync(beforeTarget, "AAAA")
    const beforeStat = statSync(beforeTarget)
    const beforePlanned = { relative: "outputs/before-backup.txt", absolute: beforeTarget, exists: true }
    let beforeObserved = false
    const stageBefore = beginCommitStage(ws.workspace, limits, [], reviewFor([beforePlanned]), (step, relative) => {
      if (step === "before-backup" && relative === "outputs/before-backup.txt") {
        beforeObserved = true
        writeFileSync(beforeTarget, "BBBB")
        utimesSync(beforeTarget, beforeStat.atime, beforeStat.mtime)
      }
    })
    const stagedBefore = join(stageBefore.subdir("out"), "before-backup.txt")
    writeFileSync(stagedBefore, "replacement")
    assert.throws(
      () => stageBefore.finalize([{ staged: stagedBefore, finalRelative: "outputs/before-backup.txt" }]),
      (error: unknown) => error instanceof Error && /changed since the preview/.test(error.message),
    )
    assert.equal(beforeObserved, true)
    assert.equal(readFileSync(beforeTarget, "utf8"), "BBBB")
    assert.equal(statSync(beforeTarget).ino, beforeStat.ino)
    stageBefore.cleanup()
    assert.equal(existsSync(stageBefore.directory.absolute), false)

    // Same-byte inode replacement after the pre-check: verify the moved backup and restore the replacement.
    const swapped = join(outputs, "swap.txt")
    writeFileSync(swapped, "same bytes")
    const swapStat = statSync(swapped)
    const swapPlanned = { relative: "outputs/swap.txt", absolute: swapped, exists: true }
    let replacementIno = 0
    const stageSwap = beginCommitStage(ws.workspace, limits, [], reviewFor([swapPlanned]), (step, relative) => {
      if (step === "before-backup-rename" && relative === "outputs/swap.txt") {
        const replacement = join(outputs, "swap-replacement.tmp")
        writeFileSync(replacement, "same bytes")
        utimesSync(replacement, swapStat.atime, swapStat.mtime)
        replacementIno = statSync(replacement).ino
        renameSync(replacement, swapped)
      }
    })
    const stagedSwap = join(stageSwap.subdir("out"), "swap.txt")
    writeFileSync(stagedSwap, "replacement output")
    assert.throws(
      () => stageSwap.finalize([{ staged: stagedSwap, finalRelative: "outputs/swap.txt" }]),
      (error: unknown) => error instanceof Error && /changed before it could be backed up/.test(error.message),
    )
    assert.equal(readFileSync(swapped, "utf8"), "same bytes")
    assert.equal(statSync(swapped).ino, replacementIno)
    stageSwap.cleanup()
    assert.equal(existsSync(stageSwap.directory.absolute), false)

    // A new destination appearing immediately before atomic link install is kept; ours is never installed over it.
    const appeared = join(outputs, "appeared.txt")
    const appearedPlanned = { relative: "outputs/appeared.txt", absolute: appeared, exists: false }
    let installObserved = false
    const stageAppeared = beginCommitStage(ws.workspace, limits, [], reviewFor([appearedPlanned]), (step, relative) => {
      if (step === "before-install" && relative === "outputs/appeared.txt") {
        installObserved = true
        writeFileSync(appeared, "appeared during install")
      }
    })
    const stagedAppeared = join(stageAppeared.subdir("out"), "appeared.txt")
    writeFileSync(stagedAppeared, "our new content")
    assert.throws(
      () => stageAppeared.finalize([{ staged: stagedAppeared, finalRelative: "outputs/appeared.txt" }]),
      (error: unknown) => error instanceof Error && /appeared after the preview/.test(error.message),
    )
    assert.equal(installObserved, true)
    assert.equal(readFileSync(appeared, "utf8"), "appeared during install")
    stageAppeared.cleanup()
    assert.equal(existsSync(stageAppeared.directory.absolute), false)

    // Third-party content appearing between backup and install is preserved with the original retained and uncertain.
    const raced = join(outputs, "raced.txt")
    writeFileSync(raced, "original raced")
    const racedPlanned = { relative: "outputs/raced.txt", absolute: raced, exists: true }
    const stageRaced = beginCommitStage(ws.workspace, limits, [], reviewFor([racedPlanned]), (step, relative) => {
      if (step === "before-install" && relative === "outputs/raced.txt") {
        writeFileSync(raced, "third party before install")
      }
    })
    const stagedRaced = join(stageRaced.subdir("out"), "raced.txt")
    writeFileSync(stagedRaced, "our raced output")
    assert.throws(
      () => stageRaced.finalize([{ staged: stagedRaced, finalRelative: "outputs/raced.txt" }]),
      (error: unknown) =>
        error instanceof Error &&
        /outcome is uncertain/.test(error.message) &&
        /Do not retry/.test(error.message) &&
        /refused to replace it/.test(error.message) &&
        /kept the previous file/.test(error.message),
    )
    assert.equal(readFileSync(raced, "utf8"), "third party before install")
    assert.equal(readFileSync(join(stageRaced.directory.absolute, "backup", "file-0"), "utf8"), "original raced")
    assert.equal(existsSync(stageRaced.directory.absolute), true)
  } finally {
    ws.cleanup()
  }
})

test("staging creates private directories before moving originals and preserves held-writer or post-install changes", () => {
  const ws = createTempWorkspace("pdf-behaviour-final-verification-")
  const limits = { maxStagedBytes: 1024 * 1024, timeoutMs: 120_000 }
  try {
    const outputs = join(ws.dir, "outputs")
    mkdirSync(outputs, { recursive: true })

    // Forced quarantine-directory failure happens before any original is moved, so cleanup cannot delete it.
    const blocked = join(outputs, "blocked.txt")
    writeFileSync(blocked, "original blocked")
    const blockedPlanned = { relative: "outputs/blocked.txt", absolute: blocked, exists: true }
    const stageBlocked = beginCommitStage(ws.workspace, limits, [], reviewFor([blockedPlanned]))
    writeFileSync(join(stageBlocked.directory.absolute, "quarantine"), "forced failure")
    const stagedBlocked = join(stageBlocked.subdir("out"), "blocked.txt")
    writeFileSync(stagedBlocked, "replacement blocked")
    assert.throws(
      () => stageBlocked.finalize([{ staged: stagedBlocked, finalRelative: "outputs/blocked.txt" }]),
      (error: unknown) => error instanceof Error && /private staging directories could not be created/.test(error.message),
    )
    assert.throws(
      () => stageBlocked.cleanup(),
      (error: unknown) => error instanceof Error && /unknown entries were preserved/.test(error.message),
    )
    assert.equal(readFileSync(blocked, "utf8"), "original blocked")
    assert.equal(readFileSync(join(stageBlocked.directory.absolute, "quarantine"), "utf8"), "forced failure")
    assert.equal(existsSync(stageBlocked.directory.absolute), true)

    // A writer holding an original descriptor edits the moved backup; completion must not delete it.
    const held = join(outputs, "held.txt")
    writeFileSync(held, "original held")
    const heldPlanned = { relative: "outputs/held.txt", absolute: held, exists: true }
    const heldFd = openSync(held, "r+")
    try {
      const stageHeld = beginCommitStage(ws.workspace, limits, [], reviewFor([heldPlanned]), (step, relative) => {
        if (step === "after-backup" && relative === "outputs/held.txt") {
          writeSync(heldFd, "edited through held descriptor", 0, "utf8")
        }
      })
      const stagedHeld = join(stageHeld.subdir("out"), "held.txt")
      writeFileSync(stagedHeld, "new held output")
      assert.throws(
        () => stageHeld.finalize([{ staged: stagedHeld, finalRelative: "outputs/held.txt" }]),
        (error: unknown) =>
          error instanceof Error &&
          /outcome is uncertain/.test(error.message) &&
          /Do not retry/.test(error.message) &&
          /previous file changed while the commit was in progress/.test(error.message),
      )
      assert.equal(readFileSync(held, "utf8"), "edited through held descriptor")
      assert.equal(readFileSync(join(stageHeld.directory.absolute, "backup", "file-0"), "utf8"), "edited through held descriptor")
      assert.equal(existsSync(stageHeld.directory.absolute), true)
    } finally {
      closeSync(heldFd)
    }

    // A post-install replacement detected before success is preserved, with the previous file retained and uncertain.
    const replaced = join(outputs, "replaced.txt")
    writeFileSync(replaced, "original replaced")
    const replacedPlanned = { relative: "outputs/replaced.txt", absolute: replaced, exists: true }
    const stageReplaced = beginCommitStage(ws.workspace, limits, [], reviewFor([replacedPlanned]), (step, relative) => {
      if (step === "before-complete" && relative === "outputs/replaced.txt") {
        const third = join(outputs, "post-install.tmp")
        writeFileSync(third, "third party after install")
        renameSync(third, replaced)
      }
    })
    const stagedReplaced = join(stageReplaced.subdir("out"), "replaced.txt")
    writeFileSync(stagedReplaced, "new replaced output")
    assert.throws(
      () => stageReplaced.finalize([{ staged: stagedReplaced, finalRelative: "outputs/replaced.txt" }]),
      (error: unknown) =>
        error instanceof Error &&
        /outcome is uncertain/.test(error.message) &&
        /Do not retry/.test(error.message) &&
        /final verification failed/.test(error.message),
    )
    assert.equal(readFileSync(replaced, "utf8"), "third party after install")
    assert.equal(readFileSync(join(stageReplaced.directory.absolute, "backup", "file-0"), "utf8"), "original replaced")
    assert.equal(existsSync(stageReplaced.directory.absolute), true)
  } finally {
    ws.cleanup()
  }
})

test("staging detects mutations after an early entry verification while later entries are checked", () => {
  const ws = createTempWorkspace("pdf-behaviour-multi-final-verify-")
  const limits = { maxStagedBytes: 1024 * 1024, timeoutMs: 120_000 }
  try {
    const outputs = join(ws.dir, "outputs")
    mkdirSync(outputs, { recursive: true })
    const first = join(outputs, "first.txt")
    const second = join(outputs, "second.txt")
    writeFileSync(first, "first original old bytes")
    writeFileSync(second, "second original")
    const plannedFirst = { relative: "outputs/first.txt", absolute: first, exists: true }
    const plannedSecond = { relative: "outputs/second.txt", absolute: second, exists: true }
    const heldFd = openSync(first, "r+")
    let mutated = false
    try {
      const stage = beginCommitStage(ws.workspace, limits, [], reviewFor([plannedFirst, plannedSecond]), (step, relative) => {
        if (step === "after-final-backup-check" && relative === "outputs/second.txt" && !mutated) {
          mutated = true
          writeSync(heldFd, "edited old bytes after early verify", 0, "utf8")
        }
      })
      const stagedFirst = join(stage.subdir("out"), "first.txt")
      const stagedSecond = join(stage.subdir("out"), "second.txt")
      writeFileSync(stagedFirst, "first new")
      writeFileSync(stagedSecond, "second new")
      assert.throws(
        () => stage.finalize([
          { staged: stagedFirst, finalRelative: "outputs/first.txt" },
          { staged: stagedSecond, finalRelative: "outputs/second.txt" },
        ]),
        (error: unknown) =>
          error instanceof Error &&
          /outcome is uncertain/.test(error.message) &&
          /Do not retry/.test(error.message) &&
          /previous file changed while the commit was in progress/.test(error.message),
      )
      assert.equal(mutated, true)
      assert.equal(readFileSync(first, "utf8"), "edited old bytes after early verify")
      assert.equal(readFileSync(second, "utf8"), "second original")
      assert.equal(readFileSync(join(stage.directory.absolute, "backup", "file-0"), "utf8"), "edited old bytes after early verify")
      assert.equal(readFileSync(join(stage.directory.absolute, "backup", "file-1"), "utf8"), "second original")
      assert.equal(existsSync(stage.directory.absolute), true)
    } finally {
      closeSync(heldFd)
    }
  } finally {
    ws.cleanup()
  }
})

test("staging cleanup guards preserve replaced outputs, edited quarantines and unknown files", () => {
  const ws = createTempWorkspace("pdf-behaviour-cleanup-guards-")
  const limits = { maxStagedBytes: 1024 * 1024, timeoutMs: 120_000 }
  try {
    const outputs = join(ws.dir, "outputs")
    mkdirSync(outputs, { recursive: true })

    // Installed destination replaced after its second check while later entries are checked.
    const first = join(outputs, "clean-first.txt")
    const second = join(outputs, "clean-second.txt")
    writeFileSync(first, "first old")
    writeFileSync(second, "second old")
    const plannedFirst = { relative: "outputs/clean-first.txt", absolute: first, exists: true }
    const plannedSecond = { relative: "outputs/clean-second.txt", absolute: second, exists: true }
    let secondChecks = 0
    let replaced = false
    const stageReplaced = beginCommitStage(ws.workspace, limits, [], reviewFor([plannedFirst, plannedSecond]), (step, relative) => {
      if (step === "after-final-installed-check" && relative === "outputs/clean-second.txt") {
        secondChecks += 1
        if (secondChecks === 2 && !replaced) {
          replaced = true
          const third = join(outputs, "clean-third.tmp")
          writeFileSync(third, "third party after second check")
          renameSync(third, second)
        }
      }
    })
    const stagedFirst = join(stageReplaced.subdir("out"), "clean-first.txt")
    const stagedSecond = join(stageReplaced.subdir("out"), "clean-second.txt")
    writeFileSync(stagedFirst, "first new")
    writeFileSync(stagedSecond, "second new")
    assert.throws(
      () => stageReplaced.finalize([
        { staged: stagedFirst, finalRelative: "outputs/clean-first.txt" },
        { staged: stagedSecond, finalRelative: "outputs/clean-second.txt" },
      ]),
      (error: unknown) =>
        error instanceof Error &&
        /outcome is uncertain/.test(error.message) &&
        /installed output .*clean-second\.txt.*changed during cleanup/.test(error.message),
    )
    assert.equal(replaced, true)
    assert.equal(readFileSync(second, "utf8"), "third party after second check")
    assert.equal(readFileSync(join(stageReplaced.directory.absolute, "backup", "file-0"), "utf8"), "first old")
    assert.equal(readFileSync(join(stageReplaced.directory.absolute, "backup", "file-1"), "utf8"), "second old")
    assert.equal(existsSync(stageReplaced.directory.absolute), true)

    // Held writer edits the verified quarantined output during later rollback work; cleanup must not delete it.
    const qFirst = join(outputs, "quarantine-first.txt")
    const qSecond = join(outputs, "quarantine-second.txt")
    const plannedQFirst = { relative: "outputs/quarantine-first.txt", absolute: qFirst, exists: false }
    const plannedQSecond = { relative: "outputs/quarantine-second.txt", absolute: qSecond, exists: false }
    let quarantineFd: number | undefined
    const stageQuarantine = beginCommitStage(ws.workspace, limits, [], reviewFor([plannedQFirst, plannedQSecond]), (step, relative) => {
      if (step === "before-install" && relative === "outputs/quarantine-second.txt") {
        throw new Error("synthetic second install failure")
      }
      if (step === "after-quarantine-verified" && relative === "outputs/quarantine-first.txt" && quarantineFd !== undefined) {
        writeSync(quarantineFd, "edited quarantined output", 0, "utf8")
      }
    })
    const stagedQFirst = join(stageQuarantine.subdir("out"), "quarantine-first.txt")
    const stagedQSecond = join(stageQuarantine.subdir("out"), "quarantine-second.txt")
    writeFileSync(stagedQFirst, "quarantine new first")
    writeFileSync(stagedQSecond, "quarantine new second")
    quarantineFd = openSync(stagedQFirst, "r+")
    try {
      assert.throws(
        () => stageQuarantine.finalize([
          { staged: stagedQFirst, finalRelative: "outputs/quarantine-first.txt" },
          { staged: stagedQSecond, finalRelative: "outputs/quarantine-second.txt" },
        ]),
        (error: unknown) => error instanceof Error && /commit failed/i.test(error.message),
      )
      assert.throws(
        () => stageQuarantine.cleanup(),
        (error: unknown) =>
          error instanceof Error &&
          /outcome is uncertain/.test(error.message) &&
          /changed after verification/.test(error.message) &&
          /preserved/.test(error.message),
      )
      assert.equal(readFileSync(join(stageQuarantine.directory.absolute, "quarantine", "installed-0"), "utf8"), "edited quarantined output")
      assert.equal(existsSync(stageQuarantine.directory.absolute), true)
    } finally {
      closeSync(quarantineFd)
    }

    // Unknown files in a committed stage are never recursively deleted.
    const unknownTarget = join(outputs, "unknown-guard.txt")
    const plannedUnknown = { relative: "outputs/unknown-guard.txt", absolute: unknownTarget, exists: false }
    const stageUnknown = beginCommitStage(ws.workspace, limits, [], reviewFor([plannedUnknown]))
    const stagedUnknown = join(stageUnknown.subdir("out"), "unknown-guard.txt")
    writeFileSync(stagedUnknown, "known output")
    writeFileSync(join(stageUnknown.subdir("out"), "planted.bin"), "keep unknown")
    assert.throws(
      () => stageUnknown.finalize([{ staged: stagedUnknown, finalRelative: "outputs/unknown-guard.txt" }]),
      (error: unknown) => error instanceof Error && /unknown entries were preserved/.test(error.message),
    )
    assert.equal(readFileSync(unknownTarget, "utf8"), "known output")
    assert.equal(readFileSync(join(stageUnknown.directory.absolute, "out", "planted.bin"), "utf8"), "keep unknown")
    assert.equal(existsSync(stageUnknown.directory.absolute), true)
  } finally {
    ws.cleanup()
  }
})

test("staging cleanup prevalidates every held file and refreshes only link metadata", () => {
  const ws = createTempWorkspace("pdf-behaviour-cleanup-preflight-")
  const limits = { maxStagedBytes: 1024 * 1024, timeoutMs: 120_000 }
  try {
    const outputs = join(ws.dir, "outputs")
    mkdirSync(outputs, { recursive: true })

    // A held file changed before cleanup starts is caught by the full prevalidation sweep before any unlink, so a
    // later backup is not discarded while the changed file is still available.
    const preflightFirst = join(outputs, "preflight-first.txt")
    const preflightSecond = join(outputs, "preflight-second.txt")
    writeFileSync(preflightFirst, "preflight original")
    const plannedPreflightFirst = { relative: "outputs/preflight-first.txt", absolute: preflightFirst, exists: true }
    const plannedPreflightSecond = { relative: "outputs/preflight-second.txt", absolute: preflightSecond, exists: false }
    let preflightStagedSecond = ""
    let preflightMutated = false
    const stagePreflight = beginCommitStage(ws.workspace, limits, [], reviewFor([plannedPreflightFirst, plannedPreflightSecond]), (step, relative) => {
      if (step === "before-install" && relative === "outputs/preflight-second.txt") {
        throw new Error("synthetic install failure before second output")
      }
      if (step === "after-quarantine-verified" && relative === "outputs/preflight-first.txt" && !preflightMutated) {
        preflightMutated = true
        writeFileSync(preflightStagedSecond, "edited staged output during rollback")
      }
    })
    const preflightStagedFirst = join(stagePreflight.subdir("out"), "preflight-first.txt")
    preflightStagedSecond = join(stagePreflight.subdir("out"), "preflight-second.txt")
    writeFileSync(preflightStagedFirst, "preflight new first")
    writeFileSync(preflightStagedSecond, "preflight new second")
    assert.throws(
      () => stagePreflight.finalize([
        { staged: preflightStagedFirst, finalRelative: "outputs/preflight-first.txt" },
        { staged: preflightStagedSecond, finalRelative: "outputs/preflight-second.txt" },
      ]),
      (error: unknown) => error instanceof Error && /commit failed/i.test(error.message),
    )
    assert.throws(
      () => stagePreflight.cleanup(),
      (error: unknown) =>
        error instanceof Error &&
        /outcome is uncertain/.test(error.message) &&
        /changed after verification/.test(error.message) &&
        /preserved/.test(error.message),
    )
    assert.equal(preflightMutated, true)
    assert.equal(readFileSync(join(stagePreflight.directory.absolute, "backup", "file-0"), "utf8"), "preflight original")
    assert.equal(readFileSync(join(stagePreflight.directory.absolute, "quarantine", "installed-0"), "utf8"), "preflight new first")
    assert.equal(readFileSync(preflightStagedSecond, "utf8"), "edited staged output during rollback")
    assert.equal(readFileSync(preflightFirst, "utf8"), "preflight original")
    assert.equal(existsSync(preflightSecond), false)
    assert.equal(existsSync(stagePreflight.directory.absolute), true)

    // Unlinking one hardlink alias must refresh only link-count metadata on remaining aliases, never restamp mutated
    // size/mtime/content, so the mutated staged alias is preserved as uncertain.
    const aliasFirst = join(outputs, "alias-first.txt")
    const aliasSecond = join(outputs, "alias-second.txt")
    const plannedAliasFirst = { relative: "outputs/alias-first.txt", absolute: aliasFirst, exists: false }
    const plannedAliasSecond = { relative: "outputs/alias-second.txt", absolute: aliasSecond, exists: false }
    let aliasStagedFirst = ""
    let aliasMutated = false
    const stageAlias = beginCommitStage(ws.workspace, limits, [], reviewFor([plannedAliasFirst, plannedAliasSecond]), (step, relative) => {
      if (step === "before-install" && relative === "outputs/alias-second.txt") {
        throw new Error("synthetic install failure before second new output")
      }
      if (step === "after-cleanup-unlink" && relative.endsWith("/quarantine/installed-0") && !aliasMutated) {
        aliasMutated = true
        writeFileSync(aliasStagedFirst, "mutated remaining alias during cleanup")
      }
    })
    aliasStagedFirst = join(stageAlias.subdir("out"), "alias-first.txt")
    const aliasStagedSecond = join(stageAlias.subdir("out"), "alias-second.txt")
    writeFileSync(aliasStagedFirst, "alias new first")
    writeFileSync(aliasStagedSecond, "alias new second")
    assert.throws(
      () => stageAlias.finalize([
        { staged: aliasStagedFirst, finalRelative: "outputs/alias-first.txt" },
        { staged: aliasStagedSecond, finalRelative: "outputs/alias-second.txt" },
      ]),
      (error: unknown) => error instanceof Error && /commit failed/i.test(error.message),
    )
    assert.throws(
      () => stageAlias.cleanup(),
      (error: unknown) =>
        error instanceof Error &&
        /outcome is uncertain/.test(error.message) &&
        /changed after verification/.test(error.message) &&
        /preserved/.test(error.message),
    )
    assert.equal(aliasMutated, true)
    assert.equal(readFileSync(aliasStagedFirst, "utf8"), "mutated remaining alias during cleanup")
    assert.equal(existsSync(stageAlias.directory.absolute), true)

    // A committed installed destination sharing the unlinked staged inode also cannot be restamped during cleanup.
    const committedTarget = join(outputs, "committed-cleanup-guard.txt")
    const plannedCommitted = { relative: "outputs/committed-cleanup-guard.txt", absolute: committedTarget, exists: false }
    let committedStaged = ""
    let committedMutated = false
    const stageCommitted = beginCommitStage(ws.workspace, limits, [], reviewFor([plannedCommitted]), (step, relative) => {
      if (step === "after-cleanup-unlink" && relative.endsWith("/out/committed-cleanup-guard.txt") && !committedMutated) {
        committedMutated = true
        writeFileSync(committedTarget, "mutated installed output during cleanup")
      }
    })
    committedStaged = join(stageCommitted.subdir("out"), "committed-cleanup-guard.txt")
    writeFileSync(committedStaged, "committed new content")
    assert.throws(
      () => stageCommitted.finalize([{ staged: committedStaged, finalRelative: "outputs/committed-cleanup-guard.txt" }]),
      (error: unknown) =>
        error instanceof Error &&
        /outcome is uncertain/.test(error.message) &&
        /installed output .*committed-cleanup-guard\.txt.*changed during cleanup/.test(error.message),
    )
    assert.equal(committedMutated, true)
    assert.equal(readFileSync(committedTarget, "utf8"), "mutated installed output during cleanup")
    assert.equal(existsSync(stageCommitted.directory.absolute), true)

    // The installed-destination sweep runs before the final private-file guard at unlink, so a held writer editing a
    // backup during that sweep is detected instead of deleting the changed backup on a stale earlier check.
    const scanExisting = join(outputs, "scan-existing.txt")
    const scanNew = join(outputs, "scan-new.txt")
    writeFileSync(scanExisting, "scan original")
    const plannedScanExisting = { relative: "outputs/scan-existing.txt", absolute: scanExisting, exists: true }
    const plannedScanNew = { relative: "outputs/scan-new.txt", absolute: scanNew, exists: false }
    const scanFd = openSync(scanExisting, "r+")
    try {
      let scanMutated = false
      const stageScan = beginCommitStage(ws.workspace, limits, [], reviewFor([plannedScanExisting, plannedScanNew]), (step, relative) => {
        if (step === "during-cleanup-drift-scan" && relative === "outputs/scan-existing.txt" && !scanMutated) {
          scanMutated = true
          writeSync(scanFd, "edited backup during destination scan", 0, "utf8")
        }
      })
      const stagedScanExisting = join(stageScan.subdir("out"), "scan-existing.txt")
      const stagedScanNew = join(stageScan.subdir("out"), "scan-new.txt")
      writeFileSync(stagedScanExisting, "scan new existing output")
      writeFileSync(stagedScanNew, "scan new output")
      assert.throws(
        () => stageScan.finalize([
          { staged: stagedScanExisting, finalRelative: "outputs/scan-existing.txt" },
          { staged: stagedScanNew, finalRelative: "outputs/scan-new.txt" },
        ]),
        (error: unknown) =>
          error instanceof Error &&
          /outcome is uncertain/.test(error.message) &&
          /changed after verification/.test(error.message) &&
          /preserved/.test(error.message),
      )
      assert.equal(scanMutated, true)
      assert.equal(readFileSync(join(stageScan.directory.absolute, "backup", "file-0"), "utf8"), "edited backup during destination scan")
      assert.equal(readFileSync(stagedScanExisting, "utf8"), "scan new existing output")
      assert.equal(readFileSync(stagedScanNew, "utf8"), "scan new output")
      assert.equal(readFileSync(scanExisting, "utf8"), "scan new existing output")
      assert.equal(readFileSync(scanNew, "utf8"), "scan new output")
      assert.equal(existsSync(stageScan.directory.absolute), true)
    } finally {
      closeSync(scanFd)
    }

    // On partial rollback a changed backup is restored best-effort, keeps its original guard (no restamping), and stays
    // uncertain with both backups available in the retained work directory.
    const changedFirst = join(outputs, "changed-backup-first.txt")
    const changedSecond = join(outputs, "changed-backup-second.txt")
    writeFileSync(changedFirst, "changed original first")
    writeFileSync(changedSecond, "changed original second")
    const plannedChangedFirst = { relative: "outputs/changed-backup-first.txt", absolute: changedFirst, exists: true }
    const plannedChangedSecond = { relative: "outputs/changed-backup-second.txt", absolute: changedSecond, exists: true }
    const changedFd = openSync(changedFirst, "r+")
    try {
      const stageChanged = beginCommitStage(ws.workspace, limits, [], reviewFor([plannedChangedFirst, plannedChangedSecond]), (step, relative) => {
        if (step === "after-backup" && relative === "outputs/changed-backup-first.txt") {
          writeSync(changedFd, "edited old bytes through held descriptor", 0, "utf8")
        }
        if (step === "before-install" && relative === "outputs/changed-backup-second.txt") {
          throw new Error("synthetic partial rollback interruption")
        }
      })
      const stagedChangedFirst = join(stageChanged.subdir("out"), "changed-backup-first.txt")
      const stagedChangedSecond = join(stageChanged.subdir("out"), "changed-backup-second.txt")
      writeFileSync(stagedChangedFirst, "changed new first")
      writeFileSync(stagedChangedSecond, "changed new second")
      assert.throws(
        () => stageChanged.finalize([
          { staged: stagedChangedFirst, finalRelative: "outputs/changed-backup-first.txt" },
          { staged: stagedChangedSecond, finalRelative: "outputs/changed-backup-second.txt" },
        ]),
        (error: unknown) =>
          error instanceof Error &&
          /outcome is uncertain/.test(error.message) &&
          /previous file changed in the private work directory/.test(error.message) &&
          /preserved at .*backup\/file-0/.test(error.message),
      )
      stageChanged.cleanup()
      assert.equal(readFileSync(join(stageChanged.directory.absolute, "backup", "file-0"), "utf8"), "edited old bytes through held descriptor")
      assert.equal(readFileSync(join(stageChanged.directory.absolute, "backup", "file-1"), "utf8"), "changed original second")
      assert.equal(readFileSync(changedFirst, "utf8"), "edited old bytes through held descriptor")
      assert.equal(readFileSync(changedSecond, "utf8"), "changed original second")
      assert.equal(existsSync(stageChanged.directory.absolute), true)
    } finally {
      closeSync(changedFd)
    }
  } finally {
    ws.cleanup()
  }
})

test("split preview freezes the exact expected set/digest and commit refuses a changed count even with unchanged bytes", async () => {
  const ws = createTempWorkspace("pdf-behaviour-split-frozen-")
  const stateDir = mkdtempSync(join(tmpdir(), "pdf-behaviour-split-count-state-"))
  try {
    mkdirSync(join(ws.dir, "outputs"), { recursive: true })
    writeFileSync(join(ws.dir, "counted.pdf"), "%PDF-1.7 PAGES:2\n")
    const counter = join(stateDir, "calls")
    const drifting = scriptIn(ws.dir, "darkline-drifting-count", `
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const counter = ${JSON.stringify(counter)};
if (args.includes("info")) {
  const seen = fs.existsSync(counter) ? Number(fs.readFileSync(counter, "utf8")) : 0;
  fs.writeFileSync(counter, String(seen + 1));
  process.stdout.write(JSON.stringify({ schema: "reader.info/1", page_count: seen === 0 ? 2 : 3 }) + "\\n");
  process.exit(0);
}
const out = args.find((arg) => arg.startsWith("-o=")).slice(3);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out.replace("{n}", "1"), "part one");
process.stdout.write(JSON.stringify({ schema: "reader.write/1", command: "split", outputs: [] }) + "\\n");
`)
    const provider = createDarklineProvider(new DarklineRunner({ options: readOptions({ binaryPath: drifting }) }))
    const handlers = handlersFor({ workspace: ws.workspace, provider, manifest, version, hostVersion: "2.6.7" })
    const preview = (await run(handlers, "plan_transform", {
      op: "split",
      files: ["counted.pdf"],
      outPath: "outputs/parts-{n}.pdf",
    })) as {
      readonly changes: readonly string[]
      readonly payload: { readonly review?: { readonly split?: { readonly pageCount: number; readonly digest: string; readonly parts: readonly { readonly name: string; readonly relative: string; readonly pages: readonly number[] }[] } } }
    }
    const frozen = preview.payload.review?.split
    assert.ok(frozen !== undefined, "the preview payload did not freeze the split set")
    assert.equal(frozen.pageCount, 2)
    assert.equal(frozen.digest.length, 64)
    assert.deepEqual(frozen.parts.map((part) => part.relative), ["outputs/parts-1.pdf", "outputs/parts-2.pdf"])
    assert.deepEqual(frozen.parts.map((part) => part.pages), [[1], [2]])
    assert.ok(preview.changes.some((line) => line.includes('"outputs/parts-1.pdf"') && line.includes('"outputs/parts-2.pdf"')))

    const inputBefore = statSync(join(ws.dir, "counted.pdf"))
    await assert.rejects(
      () => run(handlers, "transform", { planId: "plan_split_frozen" }, { plan: preview }),
      (error: unknown) =>
        error instanceof RegisterError &&
        /PLAN_INVALID:/.test(error.message) &&
        /page count changed from 2 at preview to 3 at commit/.test(error.message),
    )
    const inputAfter = statSync(join(ws.dir, "counted.pdf"))
    assert.equal(inputAfter.size, inputBefore.size)
    assert.equal(inputAfter.ino, inputBefore.ino)
    assert.equal(existsSync(join(ws.dir, "outputs", "parts-1.pdf")), false)
    assert.equal(existsSync(join(ws.dir, "outputs", "parts-2.pdf")), false)
    assert.equal(hasWorkDir(ws.dir), false)
  } finally {
    ws.cleanup()
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test("split preview discloses every expected output or refuses an oversized plan without hidden overwrites", async () => {
  const ws = createTempWorkspace("pdf-behaviour-split-plan-size-")
  try {
    writeFileSync(join(ws.dir, "many.pdf"), "%PDF-1.7 PAGES:256\n")
    const { handlers } = cliRuntime(ws.workspace, { writeOutputs: true })
    const many = (await run(handlers, "plan_transform", {
      op: "split",
      files: ["many.pdf"],
      outPath: "m-{n}.pdf",
    })) as {
      readonly changes: readonly string[]
      readonly payload: { readonly review?: { readonly split?: { readonly parts: readonly unknown[] } } }
    }
    assert.equal(many.payload.review?.split?.parts.length, 256)
    assert.ok(many.changes.length <= 20)
    const disclosed = many.changes.join("\n")
    assert.equal((disclosed.match(/Writes "m-\d+\.pdf"\./g) ?? []).length, 256)
    assert.ok(disclosed.includes('Writes "m-001.pdf".'))
    assert.ok(disclosed.includes('Writes "m-256.pdf".'))

    for (let index = 1; index <= 256; index += 1) {
      writeFileSync(join(ws.dir, `o-${String(index).padStart(3, "0")}.pdf`), "existing")
    }
    await assert.rejects(
      () => run(handlers, "plan_transform", {
        op: "split",
        files: ["many.pdf"],
        outPath: "o-{n}.pdf",
      }),
      (error: unknown) =>
        error instanceof RegisterError &&
        /INPUT_INVALID:/.test(error.message) &&
        /needs \d+ change lines/.test(error.message) &&
        /20-line contract limit/.test(error.message),
    )
    assert.equal(readFileSync(join(ws.dir, "o-001.pdf"), "utf8"), "existing")
    assert.equal(existsSync(join(ws.dir, "o-257.pdf")), false)
  } finally {
    ws.cleanup()
  }
})

test("a later install failure removes our new files and restores swapped originals", () => {
  const ws = createTempWorkspace("pdf-behaviour-safe-rollback-")
  try {
    const outputs = join(ws.dir, "outputs")
    mkdirSync(outputs, { recursive: true })
    const first = join(outputs, "first.txt")
    writeFileSync(first, "first original")
    const second = join(outputs, "second.txt")
    const plannedFirst = { relative: "outputs/first.txt", absolute: first, exists: true }
    const plannedSecond = { relative: "outputs/second.txt", absolute: second, exists: false }
    const review = reviewFor([plannedFirst, plannedSecond])
    const stage = beginCommitStage(ws.workspace, { maxStagedBytes: 1024 * 1024, timeoutMs: 120_000 }, [], review, (step, relative) => {
      if (step === "after-install" && relative === "outputs/first.txt") {
        throw new Error("synthetic second install interruption")
      }
    })
    const stagedFirst = join(stage.subdir("out"), "first.txt")
    const stagedSecond = join(stage.subdir("out"), "second.txt")
    writeFileSync(stagedFirst, "first replacement")
    writeFileSync(stagedSecond, "second replacement")
    assert.throws(
      () => stage.finalize([
        { staged: stagedFirst, finalRelative: "outputs/first.txt" },
        { staged: stagedSecond, finalRelative: "outputs/second.txt" },
      ]),
      (error: unknown) => error instanceof Error && /commit failed/i.test(error.message),
    )
    assert.equal(readFileSync(first, "utf8"), "first original")
    assert.equal(existsSync(second), false)
    stage.cleanup()
    assert.equal(existsSync(stage.directory.absolute), false)
  } finally {
    ws.cleanup()
  }
})

test("header/footer accepts empty skipped slots and whitespace-only slots like upstream", async () => {
  const ws = createTempWorkspace("pdf-behaviour-header-slots-")
  try {
    const { handlers } = cliRuntime(ws.workspace, { writeOutputs: true })
    const isInvalid = (error: unknown): boolean => error instanceof RegisterError && /INPUT_INVALID:/.test(error.message)
    const preview = (await run(handlers, "plan_annotate", {
      op: "header_footer",
      file: "synthetic.pdf",
      outPath: "outputs/hf.pdf",
      topLeft: "",
      topCenter: "Title",
      topRight: "   ",
    })) as { readonly changes: readonly string[] }
    assert.ok(preview.changes.some((line) => line.includes('Set top-centre header/footer text to "Title".')))
    assert.ok(preview.changes.some((line) => line.includes('Set top-right header/footer text to "   ".')))
    assert.equal(preview.changes.some((line) => line.includes("top-left")), false)
    const committed = (await run(handlers, "annotate", { planId: "plan_hf_slots" }, { plan: preview })) as {
      readonly output: { readonly result: { readonly args?: readonly string[] } }
    }
    const args = committed.output.result.args ?? []
    assert.ok(args.includes("--top-center=Title"))
    assert.ok(args.includes("--top-right=   "))
    assert.equal(args.some((arg) => arg.startsWith("--top-left=")), false)

    const spaces = await run(handlers, "plan_annotate", {
      op: "header_footer",
      file: "synthetic.pdf",
      outPath: "outputs/hf2.pdf",
      topLeft: " ",
    })
    assert.notEqual(spaces, undefined)
    await assert.rejects(
      () => run(handlers, "plan_annotate", {
        op: "header_footer",
        file: "synthetic.pdf",
        outPath: "outputs/hf3.pdf",
        topLeft: "",
        topCenter: "",
      }),
      isInvalid,
    )
  } finally {
    ws.cleanup()
  }
})

test("redaction exposes removeHidden, fill, allowIncomplete and id with accurate hidden-copy disclosure", async () => {
  const ws = createTempWorkspace("pdf-behaviour-redact-options-")
  try {
    const { handlers } = cliRuntime(ws.workspace, { writeOutputs: true })
    const defaultPreview = (await run(handlers, "plan_redact", {
      file: "synthetic.pdf",
      outPath: "outputs/default.pdf",
      text: ["SECRET-PDF-42"],
    })) as { readonly changes: readonly string[] }
    assert.ok(defaultPreview.changes.some((line) => line.includes("hidden copies") && line.includes("are removed")))
    assert.ok(defaultPreview.changes.some((line) => line.includes('areas are filled with "black"')))
    const defaultCommit = (await run(handlers, "redact", { planId: "plan_redact_default" }, { plan: defaultPreview })) as {
      readonly output: { readonly result: { readonly args?: readonly string[]; readonly warnings?: readonly string[]; readonly details?: { readonly removed?: { readonly hidden?: readonly { readonly removed: boolean }[] } } } }
    }
    const defaultResult = defaultCommit.output.result
    assert.ok((defaultResult.args ?? []).includes("--remove-hidden"))
    assert.equal((defaultResult.args ?? []).includes("--allow-incomplete"), false)
    assert.equal(defaultResult.warnings?.some((warning) => warning.includes("holds redacted text")), false)
    assert.equal(defaultResult.details?.removed?.hidden?.every((entry) => entry.removed), true)

    const customPreview = (await run(handlers, "plan_redact", {
      file: "synthetic.pdf",
      outPath: "outputs/custom.pdf",
      text: ["SECRET-PDF-42"],
      regex: ["(?i)secret-pdf"],
      id: ["match-1"],
      fill: "#ff0000",
      removeHidden: false,
      allowIncomplete: true,
    })) as { readonly changes: readonly string[] }
    assert.ok(customPreview.changes.some((line) => line.includes("may remain") && line.includes("set removeHidden true")))
    assert.ok(customPreview.changes.some((line) => line.includes('areas are filled with "#ff0000"')))
    assert.ok(customPreview.changes.some((line) => line.includes("incomplete results are written")))
    assert.ok(customPreview.changes.some((line) => line.includes('Remove the find match id "match-1".')))
    const customCommit = (await run(handlers, "redact", { planId: "plan_redact_custom" }, { plan: customPreview })) as {
      readonly output: { readonly result: { readonly args?: readonly string[]; readonly warnings?: readonly string[]; readonly details?: { readonly removed?: { readonly hidden?: readonly { readonly removed: boolean }[] } } } }
    }
    const customResult = customCommit.output.result
    const args = customResult.args ?? []
    assert.equal(args.includes("--remove-hidden"), false)
    assert.ok(args.includes("--allow-incomplete"))
    assert.ok(args.includes("--fill=#ff0000"))
    assert.ok(args.includes("--id=match-1"))
    assert.ok(args.includes("--regex=(?i)secret-pdf"))
    assert.equal(customResult.warnings?.some((warning) => warning.includes("--remove-hidden")), true)
    assert.equal(customResult.details?.removed?.hidden?.some((entry) => !entry.removed), true)
  } finally {
    ws.cleanup()
  }
})

test("split bounds preview parts from page metadata and refuses inputs changed since preview", async () => {
  const ws = createTempWorkspace("pdf-behaviour-split-bounds-")
  try {
    mkdirSync(join(ws.dir, "outputs"), { recursive: true })
    writeFileSync(join(ws.dir, "huge.pdf"), "%PDF-1.7 PAGES:5001\n")
    writeFileSync(join(ws.dir, "threehundred.pdf"), "%PDF-1.7 PAGES:300\n")
    writeFileSync(join(ws.dir, "twelve.pdf"), "%PDF-1.7 PAGES:12\n")
    const { handlers } = cliRuntime(ws.workspace, { writeOutputs: true })
    const isInvalid = (error: unknown): boolean => error instanceof RegisterError && /INPUT_INVALID:/.test(error.message)
    await assert.rejects(
      () => run(handlers, "plan_transform", { op: "split", files: ["huge.pdf"], outPath: "outputs/many-{n}.pdf" }),
      isInvalid,
    )
    assert.equal(existsSync(join(ws.dir, "outputs", "many-01.pdf")), false)

    const threeHundred = (await run(handlers, "plan_transform", {
      op: "split",
      files: ["threehundred.pdf"],
      outPath: "outputs/many-{n}.pdf",
    })) as { readonly changes: readonly string[]; readonly payload: { readonly review?: { readonly split?: { readonly parts: readonly unknown[] } } } }
    assert.equal(threeHundred.payload.review?.split?.parts.length, 300)
    assert.ok(threeHundred.changes.length <= 20)
    const threeHundredText = threeHundred.changes.join("\n")
    assert.ok(threeHundredText.includes("outputs/many-001.pdf") && threeHundredText.includes("outputs/many-300.pdf"))

    const threeHundredLong = (await run(handlers, "plan_transform", {
      op: "split",
      files: ["threehundred.pdf"],
      outPath: "outputs/split-part-{n}.pdf",
    })) as { readonly changes: readonly string[]; readonly payload: { readonly review?: { readonly split?: { readonly parts: readonly unknown[] } } } }
    assert.equal(threeHundredLong.payload.review?.split?.parts.length, 300)
    assert.ok(threeHundredLong.changes.length <= 20)
    assert.ok(threeHundredLong.changes.some((line) => line.includes("Write 300 parts") && line.includes("split-part-001.pdf") && line.includes("split-part-300.pdf")))

    const zeroClamp = await run(handlers, "plan_transform", {
      op: "split",
      files: ["twelve.pdf"],
      outPath: "outputs/zero-{n}.pdf",
      every: 0,
    })
    assert.ok((zeroClamp as { changes: readonly string[] }).changes.some((line) => line.includes('"outputs/zero-01.pdf"')))
    assert.ok((zeroClamp as { changes: readonly string[] }).changes.some((line) => line.includes('"outputs/zero-12.pdf"')))

    const defaultTemplate = (await run(handlers, "plan_transform", { op: "split", files: ["twelve.pdf"] })) as { readonly changes: readonly string[] }
    assert.ok(defaultTemplate.changes.some((line) => line.includes('"twelve-01.pdf"')))
    assert.ok(defaultTemplate.changes.some((line) => line.includes('"twelve-12.pdf"')))

    const changedPreview = await run(handlers, "plan_transform", {
      op: "split",
      files: ["twelve.pdf"],
      outPath: "outputs/changed-{n}.pdf",
    })
    writeFileSync(join(ws.dir, "twelve.pdf"), "%PDF-1.7 PAGES:12 CHANGED\n")
    await assert.rejects(
      () => run(handlers, "transform", { planId: "plan_split_changed" }, { plan: changedPreview }),
      (error: unknown) => error instanceof RegisterError && /PLAN_INVALID:/.test(error.message) && /changed since the preview/.test(error.message),
    )
    assert.equal(existsSync(join(ws.dir, "outputs", "changed-01.pdf")), false)
    assert.equal(hasWorkDir(ws.dir), false)
  } finally {
    ws.cleanup()
  }
})

test("single-input transforms reject extra files, and Markdown exports rewrite and verify figure links", async () => {
  const ws = createTempWorkspace("pdf-behaviour-transform-subset-")
  try {
    const { handlers } = cliRuntime(ws.workspace, { writeOutputs: true })
    const isInvalid = (error: unknown): boolean => error instanceof RegisterError && /INPUT_INVALID:/.test(error.message)
    const cases: readonly Readonly<Record<string, unknown>>[] = [
      { op: "pages", files: ["synthetic.pdf", "other.pdf"], outPath: "outputs/x.pdf" },
      { op: "rotate", files: ["synthetic.pdf", "other.pdf"], outPath: "outputs/x.pdf", degrees: 90 },
      { op: "crop", files: ["synthetic.pdf", "other.pdf"], outPath: "outputs/x.pdf", box: "0,0,10,10" },
      { op: "resize", files: ["synthetic.pdf", "other.pdf"], outPath: "outputs/x.pdf", size: "a4" },
      { op: "compress", files: ["synthetic.pdf", "other.pdf"], outPath: "outputs/x.pdf" },
      { op: "repair", files: ["synthetic.pdf", "other.pdf"], outPath: "outputs/x.pdf" },
      { op: "pdfa", files: ["synthetic.pdf", "other.pdf"], outPath: "outputs/x.pdf" },
      { op: "remove_watermarks", files: ["synthetic.pdf", "other.pdf"], outPath: "outputs/x.pdf", remove: "all" },
      { op: "accessibility_repair", files: ["synthetic.pdf", "other.pdf"], outPath: "outputs/x.pdf", title: "T" },
      { op: "nup", files: ["synthetic.pdf", "other.pdf"], outPath: "outputs/x.pdf" },
      { op: "booklet", files: ["synthetic.pdf", "other.pdf"], outPath: "outputs/x.pdf" },
      { op: "margins", files: ["synthetic.pdf", "other.pdf"], outPath: "outputs/x.pdf", all: 1 },
      { op: "greyscale", files: ["synthetic.pdf", "other.pdf"], outPath: "outputs/x.pdf" },
    ]
    for (const input of cases) {
      await assert.rejects(() => run(handlers, "plan_transform", input), isInvalid, JSON.stringify(input))
    }

    const preview = await run(handlers, "plan_export", {
      file: "figures.pdf",
      to: "md",
      outPath: "outputs/report.md",
      imagesDir: "assets/figures",
      frontMatter: true,
    })
    const committed = (await run(handlers, "export", { planId: "plan_figures_link" }, { plan: preview })) as {
      readonly output: { readonly result: Record<string, unknown> }
    }
    const markdown = readFileSync(join(ws.dir, "outputs", "report.md"), "utf8")
    assert.match(markdown, /!\[figure\]\(\.\.\/assets\/figures\/image-1\.png\)/)
    assert.equal(markdown.includes(".pdf-plugin-work-"), false)
    assert.equal(existsSync(join(ws.dir, "assets", "figures", "image-1.png")), true)
    assert.equal(committed.output.result.output, join(ws.dir, "outputs", "report.md"))
    assert.equal(JSON.stringify(committed).includes(".pdf-plugin-work-"), false)
  } finally {
    ws.cleanup()
  }
})

test("a missing relative Markdown figure stops the entire export before installation", async () => {
  const ws = createTempWorkspace()
  try {
    const binaryPath = scriptIn(ws.dir, "darkline-missing-figure", `
const fs = require("node:fs");
const out = process.argv.find(arg => arg.startsWith("-o=")).slice(3);
const figures = process.argv.find(arg => arg.startsWith("--images-dir=")).slice("--images-dir=".length);
fs.writeFileSync(out, "![Figure](../figures/image-1.png)\\n![Figure](../figures/image-2.png)\\n");
fs.writeFileSync(figures + "/image-1.png", "one");
process.stdout.write(JSON.stringify({ schema: "reader.export/1", images: ["../figures/image-1.png"] }));
`)
    const provider = createDarklineProvider(new DarklineRunner({ options: readOptions({ binaryPath }) }))
    const handlers = handlersFor({ workspace: ws.workspace, provider, manifest, version, hostVersion: "2.6.7" })
    const before = snapshot(ws.dir)
    const plan = await run(handlers, "plan_export", { file: "figures.pdf", to: "md", outPath: "outputs/report.md" })
    await assert.rejects(() => run(handlers, "export", { planId: "plan_missing_figure" }, { plan }), /missing figure/)
    assert.deepEqual(snapshot(ws.dir), before)
    assert.equal(hasWorkDir(ws.dir), false)
  } finally {
    ws.cleanup()
  }
})

test("real pinned darkline exports working Markdown links and reports the installed figures", async (t) => {
  const binaryPath = process.env.DARKLINE_BIN
  if (!binaryPath) return t.skip("DARKLINE_BIN is not set")
  const ws = createTempWorkspace("pdf export ")
  try {
    const opts = { cwd: ws.dir, stdio: "pipe" } as const
    writeFileSync(join(ws.dir, "base.pdf"), makeMinimalPdf(["Example report", "Keep ../figures/image-1.png as plain text."]))
    execFileSync(binaryPath, ["render", "--width=160", "-o=sample.png", "base.pdf"], opts)
    execFileSync(binaryPath, ["add-image", "--image=sample.png", "--page=1", "--box=72,160,160,207", "-o=illustrated.pdf", "base.pdf"], opts)
    const original = readFileSync(join(ws.dir, "illustrated.pdf"))
    const provider = createDarklineProvider(new DarklineRunner({ options: readOptions({ binaryPath }) }))
    const handlers = handlersFor({ workspace: ws.workspace, provider, manifest, version, hostVersion: "2.6.7" })
    for (const [stem, imagesDir, prefix] of [
      ["report", undefined, "report_images/"],
      ["review", "assets/Review #1 (50%)", "../assets/Review%20%231%20%2850%25%29/"],
      ["same", "figures", "../figures/"],
    ] as const) {
      const outPath = `outputs/${stem}.md`
      const plan = await run(handlers, "plan_export", { file: "illustrated.pdf", to: "md", outPath, ...(imagesDir ? { images: "dir", imagesDir } : {}) })
      assert.equal(existsSync(join(ws.dir, outPath)), false)
      const answer = await run(handlers, "export", { planId: `plan_${stem}` }, { plan }) as { output: { result: { images: string[]; chars: number } } }
      const markdown = readFileSync(join(ws.dir, outPath), "utf8")
      assert.ok(markdown.includes("Keep ../figures/image-1.png as plain text."))
      const link = /!\[Figure\]\(([^)]+)\)/u.exec(markdown)?.[1] ?? ""
      assert.ok(link.startsWith(prefix), markdown)
      const path = join(ws.dir, "outputs", decodeURIComponent(link))
      assert.deepEqual(answer.output.result.images, [path])
      assert.equal(answer.output.result.chars, Array.from(markdown).length)
      assert.equal(readFileSync(path).subarray(1, 4).toString(), "PNG")
      assert.equal(hasWorkDir(ws.dir), false)
    }
    assert.deepEqual(readFileSync(join(ws.dir, "illustrated.pdf")), original)
  } finally {
    ws.cleanup()
  }
})

test("alt validation rejects whitespace-only and control-bearing values without echoing rejected input", async () => {
  const ws = createTempWorkspace("pdf-behaviour-alt-validation-")
  try {
    const { handlers } = runtimeFor(ws.workspace)
    const isInvalid = (error: unknown): boolean => error instanceof RegisterError && /INPUT_INVALID:/.test(error.message)
    for (const alt of ["1:1=   ", "1:1=", "1:1=\t\t"]) {
      await assert.rejects(
        () => run(handlers, "plan_transform", {
          op: "accessibility_repair",
          files: ["synthetic.pdf"],
          outPath: "outputs/a.pdf",
          alts: [alt],
        }),
        isInvalid,
      )
    }
    const controlAlt = "1:1=bad\u0007secret"
    await assert.rejects(
      () => run(handlers, "plan_transform", {
        op: "accessibility_repair",
        files: ["synthetic.pdf"],
        outPath: "outputs/a.pdf",
        alts: [controlAlt],
      }),
      (error: unknown) => {
        assert.ok(error instanceof RegisterError && /INPUT_INVALID:/.test(error.message))
        assert.equal(error.message.includes("bad"), false)
        assert.equal(error.message.includes("\u0007"), false)
        assert.equal(error.message.includes("secret"), false)
        return true
      },
    )
    const controlDecoration = "1:2\u0007secret"
    await assert.rejects(
      () => run(handlers, "plan_transform", {
        op: "accessibility_repair",
        files: ["synthetic.pdf"],
        outPath: "outputs/a.pdf",
        decoratives: [controlDecoration],
      }),
      (error: unknown) => {
        assert.ok(error instanceof RegisterError && /INPUT_INVALID:/.test(error.message))
        assert.equal(error.message.includes("\u0007"), false)
        assert.equal(error.message.includes("secret"), false)
        return true
      },
    )
  } finally {
    ws.cleanup()
  }
})

test("transform previews list deleted pages first and show set options on one line; annotate shows author", async () => {
  const ws = createTempWorkspace("pdf-behaviour-preview-details-")
  try {
    const { handlers } = runtimeFor(ws.workspace)

    const del = (await run(handlers, "plan_transform", {
      op: "pages",
      files: ["sample.pdf"],
      outPath: "outputs/del.pdf",
      deletePages: "2-2999",
      degrees: 180,
      pages: "all",
    })) as { readonly changes: readonly string[] }
    assert.match(del.changes[0] ?? "", /^Delete pages "2-2999"/)
    assert.ok(del.changes.some((line) => line.includes('pages "all"') && line.includes("rotate 180°")))

    const crop = (await run(handlers, "plan_transform", {
      op: "crop",
      files: ["sample.pdf"],
      outPath: "outputs/crop.pdf",
      box: "10,20,300,400",
      pages: "1-2",
    })) as { readonly changes: readonly string[] }
    assert.ok(crop.changes.some((line) => line.includes('crop box "10,20,300,400"') && line.includes('pages "1-2"')))

    const resize = (await run(handlers, "plan_transform", {
      op: "resize",
      files: ["sample.pdf"],
      outPath: "outputs/resize.pdf",
      size: "a4",
      center: true,
    })) as { readonly changes: readonly string[] }
    assert.ok(resize.changes.some((line) => line.includes('paper "a4"') && line.includes("centre content")))

    const compress = (await run(handlers, "plan_transform", {
      op: "compress",
      files: ["sample.pdf"],
      outPath: "outputs/compress.pdf",
      images: true,
      quality: 75,
    })) as { readonly changes: readonly string[] }
    assert.ok(compress.changes.some((line) => line.includes("quality 75") && line.includes("recompress images")))

    const wm = (await run(handlers, "plan_transform", {
      op: "remove_watermarks",
      files: ["sample.pdf"],
      outPath: "outputs/nowm.pdf",
      remove: "wm-1,wm-2",
    })) as { readonly changes: readonly string[] }
    assert.ok(wm.changes.some((line) => line.includes('watermark "wm-1,wm-2"')))

    const note = (await run(handlers, "plan_annotate", {
      op: "annotate",
      file: "sample.pdf",
      outPath: "outputs/note.pdf",
      type: "note",
      page: 1,
      box: "10,10,20,20",
      text: "approved",
      author: "Someone Else",
      subject: "Review",
    })) as { readonly changes: readonly string[] }
    assert.ok(note.changes.some((line) => line.includes('author "Someone Else"') && line.includes('subject "Review"')))
  } finally {
    ws.cleanup()
  }
})

test("previews warn when compress, flatten or redact may break a digital signature", async () => {
  const ws = createTempWorkspace("pdf-behaviour-signature-warning-")
  try {
    writeFileSync(join(ws.dir, "signed.pdf"), "%PDF-1.7\n1 0 obj << /Type /Sig /ByteRange [0 10 20 30] >> endobj\n")
    writeFileSync(join(ws.dir, "unsigned.pdf"), "%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n")
    const { handlers } = runtimeFor(ws.workspace)

    const compressSigned = (await run(handlers, "plan_transform", {
      op: "compress",
      files: ["signed.pdf"],
      outPath: "outputs/c.pdf",
    })) as { readonly changes: readonly string[] }
    assert.ok(compressSigned.changes.slice(0, 3).some((line) => /digital signature/i.test(line) && /breaks/i.test(line)))

    const flattenSigned = (await run(handlers, "plan_form", {
      op: "flatten",
      file: "signed.pdf",
      outPath: "outputs/f.pdf",
    })) as { readonly changes: readonly string[] }
    assert.ok(flattenSigned.changes.slice(0, 3).some((line) => /digital signature/i.test(line) && /breaks/i.test(line)))

    const redactSigned = (await run(handlers, "plan_redact", {
      file: "signed.pdf",
      outPath: "outputs/r.pdf",
      text: ["secret"],
    })) as { readonly changes: readonly string[] }
    assert.ok(redactSigned.changes.slice(0, 3).some((line) => /digital signature/i.test(line) && /breaks/i.test(line)))

    for (const input of [
      { op: "merge", files: ["unsigned.pdf", "signed.pdf"] },
      { op: "pages", files: ["signed.pdf"], pages: "1" },
      { op: "repair", files: ["signed.pdf"] },
      { op: "nup", files: ["signed.pdf"], perSheet: 2 },
      { op: "booklet", files: ["signed.pdf"] },
      { op: "greyscale", files: ["signed.pdf"] },
      { op: "pdfa", files: ["signed.pdf"] },
      { op: "remove_watermarks", files: ["signed.pdf"] },
    ]) {
      const plan = (await run(handlers, "plan_transform", { ...input, outPath: `outputs/${input.op}.pdf` })) as { readonly changes: readonly string[] }
      assert.match(plan.changes[1] ?? "", /digital signature/i, input.op)
    }
    const rotateSigned = (await run(handlers, "plan_transform", {
      op: "rotate",
      files: ["signed.pdf"],
      outPath: "outputs/rot.pdf",
      degrees: 90,
    })) as { readonly changes: readonly string[] }
    assert.equal(rotateSigned.changes.some((line) => /digital signature/i.test(line)), false)

    const padding = Buffer.alloc(17 * 1024 * 1024, 0x20)
    writeFileSync(join(ws.dir, "middle.pdf"), Buffer.concat([Buffer.from("%PDF-1.7\n"), padding, Buffer.from("/ByteRange [0 10 20 30]"), padding]))
    const middle = (await run(handlers, "plan_transform", { op: "compress", files: ["middle.pdf"], outPath: "outputs/m.pdf" })) as { readonly changes: readonly string[] }
    assert.match(middle.changes[1] ?? "", /digital signature/i)

    const compressUnsigned = (await run(handlers, "plan_transform", {
      op: "compress",
      files: ["unsigned.pdf"],
      outPath: "outputs/cu.pdf",
    })) as { readonly changes: readonly string[] }
    assert.equal(compressUnsigned.changes.some((line) => /digital signature/i.test(line)), false)
  } finally {
    ws.cleanup()
  }
})

test("revision, cell and measurement previews validate the full request and freeze both inputs", async () => {
  const ws = createTempWorkspace()
  try {
    const { handlers } = cliRuntime(ws.workspace, { writeOutputs: true })
    const files = ["synthetic.pdf", "other.pdf"]
    const outPath = "outputs/result.pdf"
    const cell = { page: 1, table: 1, row: 3, column: 2, text: "12 units" }
    const length = { page: 1, x1: 12, y1: 30, x2: 84, y2: 30, unit: "in" }
    const before = snapshot(ws.dir)
    for (const options of [
      { op: "overlay" }, { op: "replace_pages", files: [...files, files[0]] }, { op: "overlay", files, pages: "1" },
      { op: "overlay", files, outPath: files[1] }, { op: "replace_pages", files: [files[0], "../other.pdf"] },
      { op: "edit_cell" }, { op: "edit_cell", cell, files }, { op: "edit_cell", cell: { ...cell, table: 0 } },
      { op: "edit_cell", cell: { ...cell, text: "a\nb" } }, { op: "edit_cell", cell: { ...cell, text: "a".repeat(301) } },
      { op: "measure_length" }, { op: "measure_length", length: { ...length, x1: 84 } },
      { op: "measure_length", length: { ...length, unit: "invalid" } }, { op: "measure_length", length: { ...length, x1: -1 } },
      { op: "measure_length", length: { ...length, x1: Number.NaN } }, { op: "merge", cell }, { op: "merge", length },
    ]) {
      await assert.rejects(() => run(handlers, "plan_transform", { files: [files[0]], outPath, ...options }), /INPUT_INVALID/)
    }
    const plan = await run(handlers, "plan_transform", { op: "overlay", files, outPath })
    assert.deepEqual(snapshot(ws.dir), before)
    writeFileSync(join(ws.dir, "other.pdf"), "%PDF-1.7 changed revision\n")
    await assert.rejects(() => run(handlers, "transform", { planId: "plan_changed" }, { plan }), /PLAN_INVALID/)
    assert.equal(existsSync(join(ws.dir, outPath)), false)
    for (const options of [{ op: "edit_cell", cell }, { op: "measure_length", length }, { op: "overlay", files }, { op: "replace_pages", files }]) {
      const path = `outputs/${options.op}.pdf`
      const input = { files: ["synthetic.pdf"], outPath: path, ...options }
      const preview = await run(handlers, "plan_transform", input)
      assert.equal(existsSync(join(ws.dir, path)), false)
      const answer = await run(handlers, "transform", { planId: `plan_${options.op}` }, { plan: preview })
      assert.equal(existsSync(join(ws.dir, path)), true)
      assert.ok(JSON.stringify(answer).includes(path))
    }
    assert.equal(hasWorkDir(ws.dir), false)
  } finally {
    ws.cleanup()
  }
})

test("real pinned darkline inspects hidden text, replaces marked pages, edits cells and reads back measurements", async (t) => {
  const binaryPath = process.env.DARKLINE_BIN
  if (!binaryPath) return t.skip("DARKLINE_BIN is not set")
  const ws = createTempWorkspace()
  try {
    const provider = createDarklineProvider(new DarklineRunner({ options: readOptions({ binaryPath }) }))
    const handlers = handlersFor({ workspace: ws.workspace, provider, manifest, version, hostVersion: "2.6.7" })
    const grid = ["Item", "Quantity", "Oak", "31", "Pine", "62", "Ash", "43"].map((item, index) => {
      const x = 70 + (index % 2) * 145
      const y = 560 - Math.floor(index / 2) * 35
      return `${x} ${y} 145 35 re S BT /F1 12 Tf ${x + 8} ${y + 10} Td (${item}) Tj ET`
    }).join("\n")
    writeFileSync(join(ws.dir, "base.pdf"), makeMinimalPdf(["Original"]))
    const revised = makeMinimalPdf(["Revision"], `${grid}\nBT /F1 12 Tf 3 Tr 72 250 Td (Test hidden line) Tj ET`)
    writeFileSync(join(ws.dir, "revised.pdf"), revised)
    execFileSync(binaryPath, ["annotate", "add", "--type=square", "--page=1", "--box=60,60,50,20", "-o=marked.pdf", "base.pdf"], { cwd: ws.dir, stdio: "pipe" })
    const marked = readFileSync(join(ws.dir, "marked.pdf"))
    const sections = ["hidden", "signatures", "links", "scripts", "images", "models", "blocks", "scale", "takeoff"]
    const inspected = await run(handlers, "info", { file: "revised.pdf", sections }) as Record<string, { schema: string }>
    for (const section of sections) assert.equal(inspected[section]?.schema, `reader.${section}/1`)
    assert.equal(inspected.trust, "untrusted")
    assert.match(JSON.stringify(inspected.hidden), /Test hidden line/)
    const files = ["marked.pdf", "revised.pdf"]
    const checks = [
      { options: { op: "overlay", files }, preview: /red.*blue/, schema: "reader.overlay/1" },
      { options: { op: "replace_pages", files }, preview: /match revised pages by label/, schema: "reader.replace-pages/1" },
      { options: { op: "edit_cell", cell: { page: 1, table: 1, row: 3, column: 2, text: "97" } }, preview: /row 3, column 2 with "97"/, schema: "reader.write/1" },
      { options: { op: "measure_length", length: { page: 1, x1: 50, y1: 45, x2: 122, y2: 45, unit: "in" } }, preview: /50, 45.*122, 45/, schema: "reader.write/1" },
    ]
    for (const { options, preview, schema } of checks) {
      const outPath = `outputs/${options.op}.pdf`
      const plan = await run(handlers, "plan_transform", { files: ["revised.pdf"], ...options, outPath }) as { changes: string[] }
      assert.match(plan.changes.join(" "), preview)
      assert.equal(existsSync(join(ws.dir, outPath)), false)
      const answer = await run(handlers, "transform", { planId: `plan_${options.op}` }, { plan }) as { output: { result: { schema: string; output?: string } } }
      assert.equal(answer.output.result.schema, schema)
      if (options.files) assert.equal(answer.output.result.output, join(ws.dir, outPath))
      assert.equal(readFileSync(join(ws.dir, outPath)).subarray(0, 5).toString(), "%PDF-")
    }
    const extracted = async (file: string) => JSON.stringify(await run(handlers, "text", { file }))
    assert.match(await extracted("outputs/replace_pages.pdf"), /Revision/)
    assert.match(JSON.stringify(await run(handlers, "info", { file: "outputs/replace_pages.pdf", sections: ["annotations"] })), /square/i)
    const cells = (await provider.text(ws.workspace, { file: "outputs/edit_cell.pdf" })).records as { text: string }[]
    assert.match(cells[0]?.text ?? "", /\b97\b/)
    assert.doesNotMatch(cells[0]?.text ?? "", /\b62\b/)
    const { takeoff } = await provider.info(ws.workspace, { file: "outputs/measure_length.pdf", sections: ["takeoff"] })
    const rows = (takeoff as { rows: { value: number; unit: string }[] }).rows
    assert.equal(rows[0]?.value, 1)
    assert.equal(rows[0]?.unit, "in")
    execFileSync(binaryPath, ["scale", "set", "--pts=72", "--distance=500", "--unit=mm", "-o=scaled.pdf", "base.pdf"], { cwd: ws.dir, stdio: "pipe" })
    const plan = await run(handlers, "plan_transform", {
      op: "measure_length", files: ["scaled.pdf"], outPath: "outputs/calibrated.pdf",
      length: { page: 1, x1: 50, y1: 45, x2: 122, y2: 45, unit: "in" },
    })
    await run(handlers, "transform", { planId: "plan_calibrated" }, { plan })
    const scaled = await provider.info(ws.workspace, { file: "outputs/calibrated.pdf", sections: ["takeoff"] })
    const [measurement] = (scaled.takeoff as { rows: { value: number; unit: string }[] }).rows
    assert.equal(measurement?.unit, "mm")
    assert.ok(Math.abs((measurement?.value ?? 0) - 500) < 0.001)
    assert.deepEqual(readFileSync(join(ws.dir, "marked.pdf")), marked)
    assert.deepEqual(readFileSync(join(ws.dir, "revised.pdf")), revised)
    assert.equal(hasWorkDir(ws.dir), false)
  } finally {
    ws.cleanup()
  }
})

test("real pinned OCR reads an image-only PDF and leaves its bytes unchanged", async (t) => {
  const binaryPath = process.env.DARKLINE_BIN
  const ocrModelsDir = process.env.DARKLINE_TEST_MODELS
  if (!binaryPath || !ocrModelsDir) return t.skip("Set DARKLINE_BIN and DARKLINE_TEST_MODELS to run native OCR")
  const ws = createTempWorkspace()
  try {
    writeFileSync(join(ws.dir, "label.pdf"), makeMinimalPdf([], "BT /F1 44 Tf 60 510 Td (RELAY RADIO) Tj 0 -80 Td (BATCH 36) Tj ET"))
    const opts = { cwd: ws.dir, stdio: "pipe" } as const
    execFileSync(binaryPath, ["render", "--dpi=144", "-o=label.png", "label.pdf"], opts)
    execFileSync(binaryPath, ["images-to-pdf", "-o=scan.pdf", "label.png"], opts)
    const scan = readFileSync(join(ws.dir, "scan.pdf"))
    const provider = createDarklineProvider(new DarklineRunner({ options: readOptions({ binaryPath, ocrModelsDir }), env: { ...process.env, XDG_CACHE_HOME: ws.dir } }))
    const handlers = handlersFor({ workspace: ws.workspace, provider, manifest, version, hostVersion: "2.6.7" })
    const read = async (ocr: string) => await run(handlers, "text", { file: "scan.pdf", ocr, dpi: 144 }) as { trust: string; records: { page: number; source: string; text: string }[] }
    assert.equal((await read("off")).records[0]?.text, "")
    const recognised = await read("auto")
    assert.equal(recognised.trust, "untrusted")
    assert.equal(recognised.records[0]?.page, 1)
    assert.equal(recognised.records[0]?.source, "ocr")
    assert.match(recognised.records[0]?.text ?? "", /RELAY\s*RADIO\s*BATCH\s*36/i)
    assert.deepEqual(readFileSync(join(ws.dir, "scan.pdf")), scan)
  } finally {
    ws.cleanup()
  }
})

test("real pinned darkline fills a form and redacts text without changing the original file", async (t) => {
  const binaryPath = process.env.DARKLINE_BIN
  if (binaryPath === undefined || binaryPath === "" || !existsSync(binaryPath)) {
    t.skip("DARKLINE_BIN is not set")
    return
  }
  const ws = createTempWorkspace("pdf-behaviour-real-darkline-")
  try {
    const basePdf = join(ws.dir, "base.pdf")
    const sourcePdf = join(ws.dir, "source.pdf")
    writeFileSync(basePdf, makeMinimalPdf(["EXAMPLE-KEEP", "EXAMPLE-SECRET-42", "example-user@example.test"]))
    execFileSync(binaryPath, ["form", "add", basePdf, "--type", "text", "--name", "applicant", "--page", "1", "--box", "72,100,200,20", "-o", sourcePdf], {
      stdio: "pipe",
    })
    const originalBytes = readFileSync(sourcePdf)
    const originalHash = createHash("sha256").update(originalBytes).digest("hex")

    const provider = createDarklineProvider(new DarklineRunner({ options: readOptions({ binaryPath }) }))
    const handlers = handlersFor({ workspace: ws.workspace, provider, manifest, version, hostVersion: "2.6.7" })

    const formPlan = await run(handlers, "plan_form", {
      op: "fill",
      file: "source.pdf",
      outPath: "outputs/filled.pdf",
      fields: { applicant: "example-value" },
    })
    await run(handlers, "form", { planId: "plan_real_form" }, { plan: formPlan })
    const filledPath = join(ws.dir, "outputs/filled.pdf")
    assert.equal(existsSync(filledPath), true)
    const formsJson = execFileSync(binaryPath, ["forms", "--json", filledPath], { encoding: "utf8" })
    assert.ok(formsJson.includes("example-value"), `filled value missing from forms output: ${formsJson}`)
    assert.equal(createHash("sha256").update(readFileSync(sourcePdf)).digest("hex"), originalHash)

    const redactPlan = await run(handlers, "plan_redact", {
      file: "source.pdf",
      outPath: "outputs/redacted.pdf",
      text: ["EXAMPLE-SECRET-42"],
      pattern: ["email"],
    })
    await run(handlers, "redact", { planId: "plan_real_redact" }, { plan: redactPlan })
    const redactedPath = join(ws.dir, "outputs/redacted.pdf")
    assert.equal(existsSync(redactedPath), true)
    const extracted = execFileSync(binaryPath, ["text", "--json", redactedPath], { encoding: "utf8" })
    assert.equal(extracted.includes("EXAMPLE-SECRET-42"), false)
    assert.equal(extracted.includes("example-user@example.test"), false)
    assert.equal(extracted.includes("EXAMPLE-KEEP"), true)
    const rawRedacted = readFileSync(redactedPath, "latin1")
    assert.equal(rawRedacted.includes("EXAMPLE-SECRET-42"), false)
    assert.equal(rawRedacted.includes("example-user@example.test"), false)
    assert.equal(createHash("sha256").update(readFileSync(sourcePdf)).digest("hex"), originalHash)
  } finally {
    ws.cleanup()
  }
})
