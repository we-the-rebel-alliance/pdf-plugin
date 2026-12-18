import assert from "node:assert/strict"
import { test } from "node:test"
import { RegisterError } from "@we-the-rebel-alliance/plugin-contract/register"
import { readOptions } from "../../src/options.ts"
import { createDarklineProvider } from "../../src/provider/darkline.ts"
import { DarklineRunner } from "../../src/provider/runner.ts"
import type { RenderRequest, TextRequest, TransformRequest } from "../../src/provider/types.ts"
import { createTempWorkspace, READY_OCR, run, runtimeFor, writeFakeDarklineScript } from "../support/handlers.ts"

test("status reports ready when darkline is available and error when missing", async () => {
  const ws = createTempWorkspace()
  try {
    const ready = runtimeFor(ws.workspace)
    const ok = (await run(ready.handlers, "status", {})) as { state: string; accounts: unknown[]; nextStep: string | null }
    assert.equal(ok.state, "ready")
    assert.deepEqual(ok.accounts, [])
    assert.equal(ok.nextStep, null)

    const missing = runtimeFor(ws.workspace, {
      available: false,
      ocr: READY_OCR,
      problem: "darkline CLI binary was not found.",
    })
    const err = (await run(missing.handlers, "status", {})) as { state: string; nextStep: string | null }
    assert.equal(err.state, "error")
    assert.match(err.nextStep ?? "", /darkline/)
  } finally {
    ws.cleanup()
  }
})

test("status reports the real OCR model set, and an absent one is not a failure", async () => {
  const ws = createTempWorkspace()
  try {
    const absent = runtimeFor(ws.workspace, {
      available: true,
      binaryPath: "/usr/local/bin/darkline",
      version: "darkline 1.0.0",
      ocr: { models: [{ id: "PP-OCRv6_small_det", present: false }], ready: false },
    })
    // OCR is optional: a machine with no model directory is still ready to read PDFs.
    const ok = (await run(absent.handlers, "status", {})) as { state: string }
    assert.equal(ok.state, "ready")

    const broken = runtimeFor(ws.workspace, {
      available: true,
      binaryPath: "/usr/local/bin/darkline",
      version: "darkline 1.0.0",
      ocr: {
        modelsDir: "/home/test/.cache/reader-ocr/models",
        variant: "fp16",
        models: [
          { id: "PP-OCRv6_small_det", present: true },
          { id: "PP-OCRv6_small_rec", present: false },
        ],
        ready: false,
      },
    })
    const err = (await run(broken.handlers, "status", {})) as { state: string; nextStep: string | null }
    assert.equal(err.state, "error")
    assert.match(err.nextStep ?? "", /PP-OCR FP16 models/)
    assert.match(err.nextStep ?? "", /PP-OCRv6_small_rec/)
    assert.match(err.nextStep ?? "", /\/home\/test\/\.cache\/reader-ocr\/models/)
  } finally {
    ws.cleanup()
  }
})

test("read handlers return untrusted data and enforce workspace path confinement", async () => {
  const ws = createTempWorkspace()
  try {
    const { handlers } = runtimeFor(ws.workspace)

    const info = (await run(handlers, "info", { file: "sample.pdf", sections: ["info", "outline"] })) as Record<string, unknown>
    assert.equal(info.trust, "untrusted")
    // The provider is handed the confined absolute path, confined once by the handler.
    assert.equal(info.file, `${ws.dir}/sample.pdf`)

    const text = (await run(handlers, "text", { file: "sample.pdf", format: "markdown", ocr: "auto" })) as Record<string, unknown>
    assert.equal(text.trust, "untrusted")

    const search = (await run(handlers, "search", { mode: "find", files: ["sample.pdf"], pattern: "email" })) as Record<string, unknown>
    assert.equal(search.trust, "untrusted")

    const diff = (await run(handlers, "diff", { left: "sample.pdf", right: "other.pdf", textOnly: true })) as Record<string, unknown>
    assert.equal(diff.trust, "untrusted")

    await assert.rejects(
      () => run(handlers, "info", { file: "../outside.pdf" }),
      (err: unknown) => err instanceof RegisterError && /INPUT_INVALID:/.test(err.message),
    )
  } finally {
    ws.cleanup()
  }
})

test("every action previews without writing, commits with its plan, and rejects mismatched plans", async () => {
  const ws = createTempWorkspace()
  try {
    const { handlers, calls } = runtimeFor(ws.workspace)

    const cases: Array<{
      readonly plan: string
      readonly commit: string
      readonly input: Record<string, unknown>
      readonly expectedOp: string
      readonly expectedPath: string
    }> = [
      { plan: "plan_render", commit: "render", input: { file: "sample.pdf", pages: "1" }, expectedOp: "render", expectedPath: "outputs/pdf" },
      { plan: "plan_transform", commit: "transform", input: { op: "merge", files: ["sample.pdf", "other.pdf"], outPath: "outputs/merged.pdf" }, expectedOp: "merge", expectedPath: "outputs/merged.pdf" },
      { plan: "plan_export", commit: "export", input: { file: "sample.pdf", to: "md", outPath: "outputs/sample.md" }, expectedOp: "export:md", expectedPath: "outputs/sample.md" },
      { plan: "plan_annotate", commit: "annotate", input: { op: "stamp", file: "sample.pdf", outPath: "outputs/stamped.pdf", text: "CONFIDENTIAL" }, expectedOp: "stamp", expectedPath: "outputs/stamped.pdf" },
      { plan: "plan_form", commit: "form", input: { op: "fill", file: "sample.pdf", outPath: "outputs/filled.pdf", fields: { name: "Ada" } }, expectedOp: "form:fill", expectedPath: "outputs/filled.pdf" },
      { plan: "plan_redact", commit: "redact", input: { file: "sample.pdf", outPath: "outputs/redacted.pdf", pattern: ["email"] }, expectedOp: "redact", expectedPath: "outputs/redacted.pdf" },
    ]

    for (const item of cases) {
      const callsBefore = calls.length
      const preview = (await run(handlers, item.plan, item.input)) as { method: string; output: { operation: string; outputPath: string }; trust: string }
      assert.equal(calls.length, callsBefore, `${item.plan} must not call provider`)
      assert.equal(preview.method, item.commit)
      assert.equal(preview.trust, "untrusted")
      assert.equal(preview.output.operation, item.expectedOp)
      assert.equal(preview.output.outputPath, item.expectedPath)

      const committed = (await run(handlers, item.commit, { planId: "plan_1" }, { plan: preview })) as {
        output: { operation: string; outputPath: string }
        trust: string
      }
      assert.equal(committed.trust, "untrusted")
      assert.equal(committed.output.operation, item.expectedOp)
      assert.equal(committed.output.outputPath, item.expectedPath)

      await assert.rejects(
        () => run(handlers, item.commit, { planId: "plan_1" }, { plan: { method: "wrong" } }),
        (err: unknown) => err instanceof RegisterError && /PLAN_INVALID:/.test(err.message),
      )
    }
  } finally {
    ws.cleanup()
  }
})

test("createDarklineProvider drives the strict fake darkline CLI binary end-to-end", async () => {
  const ws = createTempWorkspace()
  try {
    const bin = writeFakeDarklineScript(ws.dir)
    const runner = new DarklineRunner({ options: readOptions({ binaryPath: bin }) })
    const provider = createDarklineProvider(runner)
    const info = await provider.info(ws.workspace, { file: "sample.pdf" })
    assert.equal(info.file, `${ws.dir}/sample.pdf`)
    const red = await provider.redact(ws.workspace, {
      file: "sample.pdf",
      outPath: "outputs/red.pdf",
      text: ["secret"],
    })
    const args = red.args as string[]
    assert.deepEqual(args.slice(0, 4), ["redact", "--json", "--quiet", `-o=${ws.dir}/outputs/red.pdf`])
    assert.ok(args.includes("--text=secret"))
    assert.deepEqual(args.slice(-2), ["--", `${ws.dir}/sample.pdf`])
  } finally {
    ws.cleanup()
  }
})

test("a render preview names the template, and a write over an existing file says so", async () => {
  const ws = createTempWorkspace()
  try {
    const { handlers } = runtimeFor(ws.workspace)
    const fresh = (await run(handlers, "plan_render", { file: "sample.pdf", output: "outputs/pdf/page-{page}.png" })) as {
      changes: readonly string[]
      payload: RenderRequest
    }
    assert.equal(fresh.changes.some((line) => line.includes("overwrites existing file")), false)
    assert.equal(fresh.payload.output, "outputs/pdf/page-{page}.png")

    // Create the destinations a single-file preview names, then preview again: the preview must say it replaces them.
    const { mkdirSync, writeFileSync } = await import("node:fs")
    mkdirSync(`${ws.dir}/outputs/pdf`, { recursive: true })
    writeFileSync(`${ws.dir}/outputs/pdf/existing.png`, "x")
    writeFileSync(`${ws.dir}/outputs/pdf/sheet.png`, "x")
    const over = (await run(handlers, "plan_render", {
      file: "sample.pdf",
      output: "outputs/pdf/existing.png",
      sheet: "outputs/pdf/sheet.png",
    })) as { changes: readonly string[] }
    assert.ok(over.changes.some((line) => line.includes('Overwrites existing file "outputs/pdf/existing.png".')))
    assert.ok(over.changes.some((line) => line.includes('Overwrites existing file "outputs/pdf/sheet.png".')))
  } finally {
    ws.cleanup()
  }
})

test("a transform preview names an existing destination, and repair checkOnly writes nothing", async () => {
  const ws = createTempWorkspace()
  try {
    const { handlers } = runtimeFor(ws.workspace)
    const { mkdirSync, writeFileSync } = await import("node:fs")
    mkdirSync(`${ws.dir}/outputs`, { recursive: true })
    writeFileSync(`${ws.dir}/outputs/existing.pdf`, "%PDF")

    const preview = (await run(handlers, "plan_transform", {
      op: "compress",
      files: ["sample.pdf"],
      outPath: "outputs/existing.pdf",
    })) as { changes: readonly string[]; payload: TransformRequest }
    assert.ok(preview.changes.some((line) => line.includes('Overwrites existing file "outputs/existing.pdf".')))

    const check = (await run(handlers, "plan_transform", {
      op: "repair",
      files: ["sample.pdf"],
      checkOnly: true,
    })) as { changes: readonly string[]; payload: TransformRequest; output: { outputPath: string } }
    assert.equal(check.payload.outPath, undefined)
    assert.equal(check.output.outputPath, `${ws.dir}/sample.pdf`)
    assert.ok(check.changes.some((line) => line.includes("without writing anything")))
  } finally {
    ws.cleanup()
  }
})

test("a redaction preview names every active target, so the person confirms all of it", async () => {
  const ws = createTempWorkspace()
  try {
    const { handlers } = runtimeFor(ws.workspace)
    const preview = (await run(handlers, "plan_redact", {
      file: "sample.pdf",
      outPath: "outputs/redacted.pdf",
      text: ["Ada Lovelace"],
      pattern: ["email", "card"],
      regex: ["\\d{3}-\\d{2}-\\d{4}"],
      area: ["1:72,96,200,20", "2:0,0,50,50"],
      pages: "1-3",
    })) as { changes: readonly string[] }

    assert.ok(preview.changes.some((line) => line.includes('text "Ada Lovelace"')))
    assert.ok(preview.changes.some((line) => line.includes("checked email pattern")))
    assert.ok(preview.changes.some((line) => line.includes("checked card pattern")))
    assert.ok(preview.changes.some((line) => line.includes("regular expression /\\d{3}-\\d{2}-\\d{4}/")))
    assert.ok(preview.changes.some((line) => line.includes("area 1:72,96,200,20")))
    assert.ok(preview.changes.some((line) => line.includes("area 2:0,0,50,50")))
    assert.ok(preview.changes.some((line) => line.includes("pages 1-3")))
    // Every target is named; nothing the commit runs is left out of the preview.
    assert.equal(preview.changes.filter((line) => line.startsWith("Remove") || line.startsWith("Clear")).length, 6)
  } finally {
    ws.cleanup()
  }
})

test("a redaction preview with no target is refused, and naming only a rectangle is enough", async () => {
  const ws = createTempWorkspace()
  try {
    const { handlers } = runtimeFor(ws.workspace)
    await assert.rejects(
      () => run(handlers, "plan_redact", { file: "sample.pdf", outPath: "outputs/r.pdf" }),
      (err: unknown) => err instanceof RegisterError && /INPUT_INVALID:/.test(err.message),
    )
    const only = (await run(handlers, "plan_redact", {
      file: "sample.pdf",
      outPath: "outputs/r.pdf",
      area: ["1:10,20,100,12"],
    })) as { changes: readonly string[] }
    assert.ok(only.changes.some((line) => line.includes("area 1:10,20,100,12")))
  } finally {
    ws.cleanup()
  }
})

test("text takes its Markdown selection through the provider, not a --markdown flag", async () => {
  const ws = createTempWorkspace()
  try {
    const bin = writeFakeDarklineScript(ws.dir)
    const provider = createDarklineProvider(new DarklineRunner({ options: readOptions({ binaryPath: bin }) }))
    const request: TextRequest = { file: "sample.pdf", format: "markdown" }
    const answer = JSON.stringify(await provider.text(ws.workspace, request))
    assert.match(answer, /"command":"text"/)
    assert.equal(answer.includes("--markdown"), false)
  } finally {
    ws.cleanup()
  }
})
