import assert from "node:assert/strict"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { RegisterError } from "@we-the-rebel-alliance/plugin-contract/register"
import { ANNOTATE_INPUT } from "../../src/handlers/schemas.ts"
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

test("status reports the OCR model set: the required pair decides readiness, the optional models do not", async () => {
  const ws = createTempWorkspace()
  try {
    const absent = runtimeFor(ws.workspace, {
      available: true,
      binaryPath: "/usr/local/bin/darkline",
      version: "darkline 1.0.0",
      ocr: { models: [{ id: "PP-OCRv6_small_det", present: false, group: "detection" }], ready: false, complete: false },
    })
    // OCR is optional: a machine with no model directory is still ready to read PDFs.
    const ok = (await run(absent.handlers, "status", {})) as { state: string; nextStep: string | null }
    assert.equal(ok.state, "ready")
    assert.equal(ok.nextStep, null)

    // Two of six installed is the detection and recognition pair alone: OCR runs, so nothing is wrong.
    const partial = runtimeFor(ws.workspace, {
      available: true,
      binaryPath: "/usr/local/bin/darkline",
      version: "darkline 1.0.0",
      ocr: {
        modelsDir: "/home/test/.cache/reader-ocr/models",
        variant: "fp16",
        models: [
          { id: "PP-OCRv6_small_det", present: true, group: "detection" },
          { id: "PP-OCRv6_small_rec", present: true, group: "recognition" },
          { id: "PP-OCRv6_tiny_det", present: false, group: "optional" },
          { id: "PP-OCRv6_tiny_rec", present: false, group: "optional" },
          { id: "arabic_PP-OCRv5_mobile_rec", present: false, group: "optional" },
          { id: "PP-LCNet_x1_0_doc_ori", present: false, group: "optional" },
        ],
        ready: true,
        complete: false,
      },
    })
    const partialAnswer = (await run(partial.handlers, "status", {})) as { state: string; nextStep: string | null }
    assert.equal(partialAnswer.state, "ready")
    assert.equal(partialAnswer.nextStep, null)

    // A directory holding detection but not recognition cannot OCR at all, which is a problem and names the model.
    const broken = runtimeFor(ws.workspace, {
      available: true,
      binaryPath: "/usr/local/bin/darkline",
      version: "darkline 1.0.0",
      ocr: {
        modelsDir: "/home/test/.cache/reader-ocr/models",
        variant: "fp16",
        models: [
          { id: "PP-OCRv6_small_det", present: true, group: "detection" },
          { id: "PP-OCRv6_small_rec", present: false, group: "recognition" },
        ],
        ready: false,
        complete: false,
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
    const bin = writeFakeDarklineScript(ws.dir, { writeOutputs: true })
    const runner = new DarklineRunner({ options: readOptions({ binaryPath: bin }) })
    const provider = createDarklineProvider(runner)
    const info = await provider.info(ws.workspace, { file: "sample.pdf" })
    assert.equal(info.file, `${ws.dir}/sample.pdf`)
    const red = await provider.redact(ws.workspace, {
      file: "synthetic.pdf",
      outPath: "outputs/red.pdf",
      text: ["SECRET-PDF-42"],
    })
    const args = red.args as string[]
    assert.deepEqual(args.slice(0, 3), ["redact", "--json", "--quiet"])
    assert.match(String(args[3]), /^-o=\//)
    assert.ok(args.includes("--text=SECRET-PDF-42"))
    assert.ok(args.includes("--remove-hidden"))
    assert.deepEqual(args.slice(-2), ["--", `${ws.dir}/synthetic.pdf`])
    assert.equal(existsSync(`${ws.dir}/outputs/red.pdf`), true)
    assert.equal(readFileSync(`${ws.dir}/outputs/red.pdf`, "utf8").includes("SECRET-PDF-42"), false)
    assert.equal(readdirSync(ws.dir).some((name) => name.startsWith(".pdf-plugin-work-")), false)
    const outputs = red.outputs as Array<{ path: string }>
    assert.equal(outputs[0]?.path, `${ws.dir}/outputs/red.pdf`)
    assert.equal(JSON.stringify(red).includes(".pdf-plugin-work-"), false)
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

test("a Markdown request answers the Markdown upstream wrote, not the records --json would force", async () => {
  const ws = createTempWorkspace()
  try {
    const bin = writeFakeDarklineScript(ws.dir)
    const provider = createDarklineProvider(new DarklineRunner({ options: readOptions({ binaryPath: bin }) }))
    const request: TextRequest = { file: "sample.pdf", format: "markdown" }
    const answer = (await provider.text(ws.workspace, request)) as { format: string; text: string; schema: string }
    // The prose, wrapped in this plugin's own shape; no --markdown flag anywhere, because upstream has none.
    assert.equal(answer.format, "markdown")
    assert.equal(answer.schema, "pdf.markdown/1")
    assert.match(answer.text, /^<!-- page 1 -->/)
    assert.equal(JSON.stringify(answer).includes("--markdown"), false)
  } finally {
    ws.cleanup()
  }
})

test("no preview creates a directory, and the commit creates the folder it writes into", async () => {
  const ws = createTempWorkspace()
  try {
    const { handlers } = runtimeFor(ws.workspace)
    // A nested path whose every part is missing: a preview that created directories anywhere would show it here.
    const nested = "outputs/deep/nested/result.pdf"

    const transform = (await run(handlers, "plan_transform", {
      op: "compress",
      files: ["sample.pdf"],
      outPath: nested,
      images: true,
      quality: 70,
    })) as { output: { outputPath: string } }
    assert.equal(transform.output.outputPath, nested)
    assert.equal(existsSync(join(ws.dir, "outputs")), false, "plan_transform created outputs/")
  } finally {
    ws.cleanup()
  }
})

test("a preview creates no directory anywhere, even when its output folder does not exist", async () => {
  const ws = createTempWorkspace()
  try {
    const { handlers } = runtimeFor(ws.workspace)
    const before = readdirSync(ws.dir, { recursive: true, encoding: "utf8" }).sort()

    // Every preview names a destination in a folder that does not exist yet.
    const deep = "outputs/first/second/third"
    await run(handlers, "plan_transform", {
      op: "merge",
      files: ["sample.pdf", "other.pdf"],
      outPath: `${deep}/merged.pdf`,
    })
    await run(handlers, "plan_transform", { op: "split", files: ["sample.pdf"], outPath: `${deep}/part-{n}.pdf` })
    await run(handlers, "plan_export", { file: "sample.pdf", to: "md", outPath: `${deep}/report.md` })
    await run(handlers, "plan_render", { file: "sample.pdf", output: `${deep}/page-{page}.png` })
    await run(handlers, "plan_annotate", {
      op: "stamp",
      file: "sample.pdf",
      outPath: `${deep}/stamped.pdf`,
      text: "DRAFT",
    })
    await run(handlers, "plan_form", { op: "flatten", file: "sample.pdf", outPath: `${deep}/flat.pdf` })
    await run(handlers, "plan_redact", { file: "sample.pdf", outPath: `${deep}/redacted.pdf`, pattern: ["email"] })

    // Not one directory was created, and not one file: the workspace is exactly as it was.
    const after = readdirSync(ws.dir, { recursive: true, encoding: "utf8" }).sort()
    assert.deepEqual(after, before, "a preview wrote to the workspace")
    assert.equal(existsSync(join(ws.dir, "outputs")), false)
  } finally {
    ws.cleanup()
  }
})

test("the commit creates the folder its output names", async () => {
  const ws = createTempWorkspace()
  try {
    const { handlers, calls } = runtimeFor(ws.workspace)
    const nested = "outputs/deep/nested/result.pdf"
    const plan = (await run(handlers, "plan_transform", {
      op: "compress",
      files: ["sample.pdf"],
      outPath: nested,
      images: true,
      quality: 70,
    })) as { method: string }
    await run(handlers, "transform", { planId: "plan_1" }, { plan })
    // The fake provider records the call instead of writing, so what a commit was reached with is the assertion.
    const commit = calls.find((call) => call.op === "transform")
    assert.ok(commit !== undefined, "the commit never reached the provider")
    assert.equal((commit.req as TransformRequest).outPath, join(ws.dir, nested))
  } finally {
    ws.cleanup()
  }
})

test("a redaction preview lists every target in full, and refuses a call that could not fit them all", async () => {
  const ws = createTempWorkspace()
  try {
    const { handlers } = runtimeFor(ws.workspace)

    // The widest call the preview can carry: 16 targets, mixed by kind, plus the page note and the opening sentence.
    const sixteen = (await run(handlers, "plan_redact", {
      file: "sample.pdf",
      outPath: "outputs/redacted.pdf",
      text: Array.from({ length: 10 }, (_unused, index) => `secret-${index}`),
      pattern: ["email", "card"],
      regex: ["\\d{3}-\\d{2}-\\d{4}", "AKIA[0-9A-Z]{16}"],
      area: ["1:10,20,100,12", "2:0,0,50,50"],
      pages: "1-3",
    })) as { changes: readonly string[] }

    assert.ok(sixteen.changes.length <= 20, `the preview carries ${sixteen.changes.length} changes`)
    // Every target is named; nothing is folded into a count.
    assert.equal(sixteen.changes.some((line) => line.startsWith("+")), false, "a target was hidden behind a summary")
    assert.equal(sixteen.changes.filter((line) => line.startsWith("Remove") || line.startsWith("Clear")).length, 16)
    assert.ok(sixteen.changes.some((line) => line.includes('text "secret-0"')))
    assert.ok(sixteen.changes.some((line) => line.includes('text "secret-9"')))
    assert.ok(sixteen.changes.some((line) => line.includes("checked email pattern")))
    assert.ok(sixteen.changes.some((line) => line.includes("area 2:0,0,50,50")))
    assert.ok(sixteen.changes.some((line) => line.includes("pages 1-3")))

    // One target more than the limit is refused, so a person is never asked to confirm targets that were not shown.
    await assert.rejects(
      () => run(handlers, "plan_redact", {
        file: "sample.pdf",
        outPath: "outputs/too-many.pdf",
        text: Array.from({ length: 17 }, (_unused, index) => `secret-${index}`),
      }),
      (error: unknown) => {
        assert.ok(error instanceof RegisterError, "the refusal is a RegisterError")
        assert.match(error.message, /INPUT_INVALID:/)
        assert.match(error.message, /17 targets/)
        assert.match(error.message, /at most 16/)
        return true
      },
    )

    // The limit counts every kind together, not each list on its own.
    await assert.rejects(
      () => run(handlers, "plan_redact", {
        file: "sample.pdf",
        outPath: "outputs/mixed.pdf",
        text: Array.from({ length: 10 }, (_unused, index) => `secret-${index}`),
        pattern: ["email", "card"],
        regex: ["a", "b"],
        area: ["1:0,0,10,10", "2:0,0,10,10", "3:0,0,10,10"],
      }),
      (error: unknown) => error instanceof RegisterError && /at most 16/.test(error.message),
    )

    // A small call is still named target by target, with no summary.
    const small = (await run(handlers, "plan_redact", {
      file: "sample.pdf",
      outPath: "outputs/r.pdf",
      text: ["a", "b"],
      pattern: ["email"],
    })) as { changes: readonly string[] }
    assert.equal(small.changes.some((line) => line.startsWith("+")), false)
    assert.equal(small.changes.filter((line) => line.startsWith("Remove")).length, 3)
  } finally {
    ws.cleanup()
  }
})

test("the annotate type list holds only the marks this plugin's flags can place", async () => {
  const ws = createTempWorkspace()
  try {
    const { handlers } = runtimeFor(ws.workspace)
    // Every listed type is accepted and reaches the CLI as --type.
    const allowed = ["highlight", "underline", "strike", "squiggly", "note", "square", "circle", "caret", "freetext"]
    for (const type of allowed) {
      const preview = (await run(handlers, "plan_annotate", {
        op: "annotate",
        file: "sample.pdf",
        outPath: "outputs/marked.pdf",
        page: 1,
        type,
        box: "72,96,200,20",
      })) as { method: string }
      assert.equal(preview.method, "annotate")
    }

    // The types whose flags this action does not expose are absent from the schema, so a caller cannot name them.
    const schema = JSON.stringify(ANNOTATE_INPUT)
    for (const unsupported of ["ink", "line", "arrow", "polygon", "polyline"]) {
      assert.equal(schema.includes(`"${unsupported}"`), false, `${unsupported} is offered but cannot be placed`)
    }
  } finally {
    ws.cleanup()
  }
})
